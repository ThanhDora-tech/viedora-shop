import {allowCreate,reserve} from './budget';
import {createHmac} from 'node:crypto';
import {z} from 'zod';
import {ApiError,db,firebase,issuer,resolveSession,verifiedAccount,type Portal} from './backend';
import type {Prisma} from './.runtime/generated/client';

const password=z.string().min(8).max(128);
const credentials={email:z.string().trim().max(254).email(),password};
const fields={
  name:z.string().trim().min(1).max(100).regex(/^[^\p{Cc}]+$/u),
  phone:z.union([z.literal(''),z.string().regex(/^(0|\+84)\d{9}$/)]),
  gender:z.enum(['','MALE','FEMALE','OTHER']),
  birthday:z.union([z.literal(''),z.iso.date().refine(d=>d>='1900-01-01'&&d<=new Date(Date.now()+7*3600000).toISOString().slice(0,10))]),
  version:z.int().nonnegative()
};
const command=z.discriminatedUnion('action',[
  z.object({action:z.literal('register'),...credentials}).strict(),
  z.object({action:z.literal('resend'),...credentials}).strict(),
  z.object({action:z.literal('profile'),...fields}).strict(),
  z.object({action:z.literal('password'),current:password,next:password}).strict()
]);
function guard(portal:Portal){
  if(portal!=='customer'||process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1')
    throw new ApiError(403,'permission');
}
export async function bindAccount(tx:Prisma.TransactionClient,id:string,verified:{email:string;authTime:number}){
  // Issuance and the password cutoff serialize on the same profile row.
  const changed=await tx.$executeRaw`INSERT INTO "prisma_probe"."PortfolioCustomerProfile" AS p ("identityId",email)
    VALUES (${id},${verified.email}) ON CONFLICT ("identityId") DO UPDATE SET email=excluded.email
    WHERE p."authAfter"<${verified.authTime}`;
  if(!changed)throw new ApiError(401,'credentials');
}
async function limitMail(email:string){
  const key=process.env.VIEDORA_CUSTOMER_SESSION_KEY;
  if(!key)throw new ApiError(503,'unavailable');
  const hash=createHmac('sha256',key).update('mail:'+email.toLowerCase()).digest('hex');
  await db().$transaction(async tx=>{
    await tx.$executeRaw`DELETE FROM "prisma_probe"."PortfolioVerificationLimit" WHERE "startedAt"<now()-interval '1 hour'`;
    for(const [name,max] of [['global',30],[hash,3]] as const){
      const n=await tx.$executeRaw`INSERT INTO "prisma_probe"."PortfolioVerificationLimit" AS l (key)
        VALUES (${name}) ON CONFLICT (key) DO UPDATE SET attempts=l.attempts+1 WHERE l.attempts<${max}`;
      if(!n)throw new ApiError(429,'slow-down');
    }
  });
}
async function verification(action:'register'|'resend',email:string,secret:string){
  await allowCreate(db());
  await limitMail(email);
  let account;
  try{
    account=await firebase(action==='register'?'signUp':'signInWithPassword',{email,password:secret,returnSecureToken:true});
  }catch(e){
    if(e instanceof ApiError&&e.status===401)throw new ApiError(400,action==='register'?'registration':'credentials');
    throw e;
  }
  if(!account.idToken||!account.localId)throw new ApiError(503,'unavailable');
  if(action==='resend'){
    const {users}=await firebase('lookup',{idToken:account.idToken});
    if(users?.length!==1||users[0].disabled||users[0].localId!==account.localId)throw new ApiError(403,'permission');
    if(users[0].emailVerified===true)return {status:'verified'};
  }
  try{
    await reserve('verify');
    await firebase('sendOobCode',{requestType:'VERIFY_EMAIL',idToken:account.idToken});
  }catch(e){if(e instanceof ApiError&&e.status===429)throw e;throw new ApiError(503,'mail-failed');}
  return {status:'sent'};
}
type Profile={name:string;gender:string;birthday:string;phone:string;version:number;email:string|null};
async function member(token:string|undefined,portal:Portal){
  guard(portal);
  const actor=await resolveSession(token,portal,'/session','POST');
  if(actor.kind!=='member')throw new ApiError(403,'personal-only');
  return actor;
}
async function read(id:string){
  const [profile]=await db().$queryRaw<Profile[]>`SELECT name,gender,birthday,phone,version,email
    FROM "prisma_probe"."PortfolioCustomerProfile" WHERE "identityId"=${id}`;
  const identity=await db().portfolioIdentity.findUniqueOrThrow({where:{id},include:{grants:true}});
  const canChangePassword=!!profile?.email&&identity.provider===issuer&&identity.grants.every(g=>['owner','member'].includes(g.kind));
  return {data:{...(profile??{name:'',phone:'',birthday:'',gender:'',version:0,email:null}),canChangePassword},subject:identity.subject};
}
export async function customerProfile(token:string|undefined,portal:Portal){
  const actor=await member(token,portal);
  return (await read(actor.id)).data;
}
export async function accountCommand(token:string|undefined,portal:Portal,input:unknown){
  guard(portal);
  const parsed=command.safeParse(input);
  if(!parsed.success)throw new ApiError(400,'account-input');
  const c=parsed.data;
  if(c.action==='register'||c.action==='resend')return verification(c.action,c.email,c.password);
  const actor=await member(token,portal);
  const id=actor.id;
  if(c.action==='profile'){
    const n=await db().$transaction(async tx=>{
      if(c.version===0)await tx.$executeRaw`INSERT INTO "prisma_probe"."PortfolioCustomerProfile" ("identityId")
        VALUES (${id}) ON CONFLICT DO NOTHING`;
      return tx.$executeRaw`UPDATE "prisma_probe"."PortfolioCustomerProfile"
        SET name=${c.name},phone=${c.phone},gender=${c.gender},birthday=${c.birthday},version=version+1
        WHERE "identityId"=${id} AND version=${c.version}`;
    });
    if(!n)throw new ApiError(409,'stale-profile');
    return {version:c.version+1};
  }
  if(c.current===c.next)throw new ApiError(400,'same-password');
  const {data,subject}=await read(id);
  if(!data.canChangePassword)throw new ApiError(403,'personal-only');
  const fresh=await firebase('signInWithPassword',{email:data.email,password:c.current,returnSecureToken:true});
  const verified=await verifiedAccount(fresh.idToken,subject);
  if(verified.email!==data.email||fresh.localId!==subject)throw new ApiError(403,'permission');
  // Fail closed before calling Firebase. Never leave old app sessions usable on a timeout.
  await db().$transaction(async tx=>{
    const n=await tx.$executeRaw`UPDATE "prisma_probe"."PortfolioCustomerProfile"
      SET "authAfter"=floor(extract(epoch FROM clock_timestamp()))::bigint+15
      WHERE "identityId"=${id} AND email=${data.email} AND "authAfter"<${verified.authTime}`;
    if(!n)throw new ApiError(401,'session');
    const active=await tx.portfolioSession.findFirst({where:{digest:actor.digest,revokedAt:null,expiresAt:{gt:new Date()},
      identity:{enabled:true,grants:{some:{portal:'customer',kind:'member',enabled:true},none:{kind:{notIn:['owner','member']}}}}}});
    if(!active)throw new ApiError(401,'session');
    await tx.portfolioSession.updateMany({where:{identityId:id,revokedAt:null},data:{revokedAt:new Date(),refreshCipher:null}});
  });
  try{
    const updated=await firebase('update',{idToken:fresh.idToken,password:c.next,returnSecureToken:true});
    if(updated.localId!==subject)throw new Error();
    await db().$executeRaw`UPDATE "prisma_probe"."PortfolioCustomerProfile"
      SET "authAfter"=floor(extract(epoch FROM clock_timestamp()))::bigint WHERE "identityId"=${id}`;
  }catch{throw new ApiError(503,'password-uncertain');}
  return {status:'changed'};
}
