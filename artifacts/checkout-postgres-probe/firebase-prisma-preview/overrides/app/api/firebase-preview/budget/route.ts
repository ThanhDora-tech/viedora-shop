import {NextResponse} from 'next/server';
import {cookies} from 'next/headers';
import {portal,sessionCookie} from '../../../../lib/firebase-preview';
import {budgetView,ApiError} from '../../../../lib/prisma-preview/backend.mjs';
const headers={'Cache-Control':'private, no-store','Vary':'Cookie'};
const token=async()=>(await cookies()).get(sessionCookie)?.value;
function fail(e:unknown){
  return NextResponse.json({error:e instanceof ApiError?e.code:'unavailable'},
    {status:e instanceof ApiError?e.status:e instanceof SyntaxError?400:503,headers});
}
export async function GET(){
  try{return NextResponse.json(await budgetView(await token(),portal),{headers});}
  catch(e){return fail(e);}
}
