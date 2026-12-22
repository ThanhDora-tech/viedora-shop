import {notFound} from 'next/navigation';
import {catalog,ApiError} from '../../../lib/prisma-preview/backend.mjs';
import {portal,readSession} from '../../../lib/firebase-preview';
import {ProductPanel} from './ProductPanel';
export default async function Product({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{sku?:string;qty?:string}>}){
  const {id}=await params;
  const data=await catalog(portal,{product:id}).catch(e=>{
    if(e instanceof ApiError&&e.status===400)notFound();
    throw e;
  });
  if(!data.rows.length)notFound();
  const {sku,qty}=await searchParams;
  const selection=typeof sku==='string'&&typeof qty==='string'&&/^[1-9][0-9]{0,2}$/.test(qty)?{sku,qty:Number(qty)}:undefined;
  return <ProductPanel rows={data.rows} signedIn={!!await readSession()} selection={selection}/>;
}
