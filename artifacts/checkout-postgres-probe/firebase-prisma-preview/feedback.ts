import {allowCreate} from './budget';
import { z } from 'zod';
import {saveMedia,type Prepared} from './media';
import { ApiError, db, resolveSession, type Portal } from './backend';

const review={orderItemId:z.uuid(),rating:z.int().min(1).max(5),content:z.string().trim().max(1000)};
const feedbackInput=z.discriminatedUnion('action',[
  z.object({action:z.literal('create'),key:z.uuid(),...review}).strict(),
  z.object({action:z.literal('edit'),id:z.uuid(),remove:z.uuid().optional(),...review}).strict(),
  z.object({action:z.literal('delete'),id:z.uuid(),orderItemId:z.uuid()}).strict(),
  z.object({action:z.literal('report'),key:z.uuid(),orderId:z.uuid(),description:z.string().trim().min(1).max(2000),
    category:z.enum(['SCAM','FRAUD','FAKE','HARASSMENT','SPAM','OTHER'])}).strict(),
  z.object({action:z.literal('close'),id:z.uuid(),status:z.enum(['RESOLVED','REJECTED']),reason:z.string().trim().min(1).max(1000)}).strict(),
]);

export async function orderReviews(token:string|undefined,portal:Portal,orderId:string){
  if(portal!=='customer')throw new ApiError(403,'customer');
  const actor=await resolveSession(token,portal);
  if(!await db().order.count({where:{id:orderId,userId:actor.id,status:'COMPLETED',deletedAt:null}}))
    throw new ApiError(404,'order');
  const reviews=await db().review.findMany({where:{userId:actor.id,orderId,deletedAt:null},
    select:{id:true,rating:true,content:true,orderItemId:true,createdAt:true,mediaUrls:true}});
  return Object.fromEntries(reviews.map(r=>[r.orderItemId,r]));
}

export async function feedback(token:string|undefined,portal:Portal,input:unknown,media?:Prepared){
  if(process.env.VERCEL_ENV==='production'||process.env.VIEDORA_CUSTOMER_PREVIEW!=='1')throw new ApiError(403,'sandbox');
  const parsed=feedbackInput.safeParse(input);
  if(!parsed.success)throw new ApiError(400,'feedback');
  const c=parsed.data;
  if(media&&c.action!=='create'&&c.action!=='edit')throw new ApiError(400,'media-action');
  if(c.action==='create'||c.action==='report')await allowCreate(db());
  if(c.action==='close'){
    const actor=await resolveSession(token,portal,'/operation','POST');
    if(portal!=='admin'||actor.kind!=='owner')throw new ApiError(403,'permission');
    const updated=await db().report.updateMany({where:{id:c.id,targetType:'ORDER',status:'PENDING',deletedAt:null},
      data:{assigneeAdminId:actor.id,status:c.status,action:c.reason,closedAt:new Date()}});
    if(!updated.count)throw new ApiError(409,'report-state');
    return {id:c.id,status:c.status};
  }
  if(portal!=='customer')throw new ApiError(403,'customer');
  const actor=await resolveSession(token,portal,'/checkout','POST');
  const userId=actor.id;
  if(c.action==='report'){
    return db().$transaction(async tx=>{
      if(!await tx.order.count({where:{id:c.orderId,userId,deletedAt:null}}))throw new ApiError(404,'order');
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'report:'+c.key},0))::text`;
      const existing=await tx.report.findUnique({where:{id:c.key}});
      if(existing){
        if(existing.reporterId!==userId||existing.targetId!==c.orderId||existing.description!==c.description||
           existing.category!==c.category||existing.deletedAt)throw new ApiError(409,'report-key');
        return {id:c.key,replayed:true};
      }
      await tx.report.create({data:{id:c.key,targetType:'ORDER',targetId:c.orderId,reporterId:userId,
        title:'Báo cáo đơn hàng',description:c.description,category:c.category}});
      return {id:c.key,replayed:false};
    });
  }
  return db().$transaction(async tx=>{
    const item=await tx.orderItem.findUnique({where:{id:c.orderItemId},include:{order:true}});
    if(!item||item.order.deletedAt||item.order.userId!==userId||item.order.status!=='COMPLETED'||
        item.order.paymentStatus!=='SUCCESS'||item.shopId!==item.order.shopId)throw new ApiError(404,'order-item');
    const {productId,shopId,orderId}=item;
    const rows=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "prisma_probe"."Product"
      WHERE id=${productId} AND "shopId"=${shopId} FOR UPDATE`;
    if(rows.length!==1)throw new ApiError(409,'product');
    const current=await tx.review.findUnique({where:{userId_orderItemId:{userId,orderItemId:item.id}}});
    if(c.action==='create'){
      if(current){
        if(current.id===c.key&&current.rating===c.rating&&current.content===c.content){
          if(media){
            const [match]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "prisma_probe"."PortfolioReviewMedia"
              WHERE "reviewId"=${current.id} AND "sourceHash"=${media.metadata.hash} AND "userId"=${userId}`;
            if(!match)throw new ApiError(409,'media-conflict');
          }
          return {id:current.id,replayed:true};
        }
        throw new ApiError(409,'review-exists');
      }
      if(await tx.portfolioAudit.count({where:{id:'removed-review-'+c.key}}))throw new ApiError(409,'deleted-review');
      await tx.review.create({data:{id:c.key,userId,orderItemId:item.id,orderId,productId,sellerId:shopId,rating:c.rating,content:c.content}});
    } else {
      if(!current||current.deletedAt||current.id!==c.id||current.productId!==productId||
          current.sellerId!==shopId||current.orderId!==orderId)throw new ApiError(404,'review');
      if(c.action==='delete'){
        await tx.review.delete({where:{id:current.id}});
        await tx.portfolioAudit.create({data:{id:'removed-review-'+c.id,actorId:userId,operation:'review-delete',target:c.id,before:'active'}});
      }else await tx.review.update({where:{id:c.id},data:{rating:c.rating,content:c.content}});
    }
    if(c.action!=='delete')await saveMedia(tx,userId,item.id,c.action==='create'?c.key:c.id,media,c.action==='edit'?c.remove:undefined);
    const groups=await tx.review.groupBy({by:['rating'],where:{productId,deletedAt:null},_count:{_all:true}});
    const counts=[0,0,0,0,0,0];
    for(const g of groups)counts[g.rating]=g._count._all;
    const ratingCount=counts.reduce((a,b)=>a+b,0);
    const ratingSum=counts.reduce((a,b,i)=>a+b*i,0);
    const averageRate=ratingCount?ratingSum/ratingCount:0;
    const aggregate={totalReviews:ratingCount,averageRating:averageRate,star1Count:counts[1],star2Count:counts[2],
      star3Count:counts[3],star4Count:counts[4],star5Count:counts[5]};
    await tx.ratingAggregate.upsert({where:{productId},create:{productId,...aggregate},update:aggregate});
    await tx.product.update({where:{id:productId},data:{ratingCount,ratingSum,averageRate}});
    return {id:c.action==='create'?c.key:c.id,replayed:false};
  },{timeout:15000});
}
