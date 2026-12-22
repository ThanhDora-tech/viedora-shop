'use client';
import {useState,useRef} from 'react';
import {ProductAI} from './ProductAI';
import {Package,Store,ShoppingCart} from 'lucide-react';
import {loginPath} from '../../../lib/return-path';
import {type Item,money,wrap,request,explain,shopName} from '../../cart/shop';
import type {Choice} from '../../inventory/ProductDetails';
type Sku=Item&{description:string;weightGram:number;soldCount:number;averageRate:number;ratingCount:number;
  images:string[];brand:Choice|null;categories:Choice[];attributes:{name:string;value:string}[]};
export function ProductPanel({rows,signedIn,selection}:{rows:Sku[];signedIn:boolean;selection?:{sku:string;qty:number}}){
  const match=selection&&rows.find(r=>r.skuId===selection.sku&&r.stock>0);
  const restore=match&&selection&&match.stock>=selection.qty;
  const [item,select]=useState(match??rows.find(r=>r.stock>0)??rows[0]);
  const [quantity,setQuantity]=useState(restore?selection.qty:1);
  const images=item.images.filter(src=>src.startsWith('/api/firebase-preview/product-image?id='));
  const [index,setIndex]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(selection&&!restore?'Tồn kho hoặc phân loại đã thay đổi. Hãy kiểm tra lại lựa chọn.':'');
  const lock=useRef(false);
  async function add(buy:boolean){
    if(lock.current)return;
    const target='/product/'+item.productId+'?sku='+item.skuId+'&qty='+quantity;
    if(!signedIn){location.assign(loginPath(target));return;}
    lock.current=true;setBusy(true);setError('');
    try{
      const cart=await request({action:'add',productId:item.productId,skuId:item.skuId,quantity},'cart',target);
      const line=cart.items.find((i:Item)=>i.skuId===item.skuId);
      if(!line)throw Error('Chưa thêm được sản phẩm vào giỏ.');
      location.assign(buy?'/payment?items='+line.id:'/cart');
    }catch(e){setError(explain(e));lock.current=false;setBusy(false);}
  }
  return <div className={wrap}>
    <nav className="text-sm text-ink-muted"><a href="/search" className="hover:text-primary">Sản phẩm</a> / {item.name}</nav>
    <section className="card p-4 md:p-6 grid md:grid-cols-[2fr_3fr] gap-6">
      {images.length?<div className="space-y-3">
        <img src={images[index]} alt={item.name} className="rounded-lg aspect-square object-contain w-full bg-surface-muted"/>
        {images.length>1&&<div className="grid grid-cols-4 gap-2">{images.map((src,i)=>
          <button key={src} aria-label={'Xem ảnh '+(i+1)} aria-pressed={index===i} onClick={()=>setIndex(i)}
            className={'border rounded-lg '+(index===i?'border-primary':'border-border-subtle')}>
            <img src={src} alt="" className="aspect-square w-full object-contain"/></button>)}</div>}
      </div>:<div className="rounded-lg bg-surface-muted min-h-44 grid place-items-center text-ink-muted"><Package size={88} strokeWidth={1.1} aria-label="Chưa có ảnh"/></div>}
      <div className="space-y-4">
        <h1 className="text-xl md:text-2xl font-semibold">{item.name}</h1>
        {item.brand&&<p className="text-sm">Thương hiệu <a href={'/search?brand='+item.brand.id} className="text-primary">{item.brand.name}</a></p>}
        {!!item.categories.length&&<div className="flex flex-wrap text-sm gap-3">Danh mục
          {item.categories.map(c=><a key={c.id} className="text-primary" href={'/search?category='+c.id}>{c.name}</a>)}</div>}
        <p className="text-sm text-ink-muted">{item.ratingCount?item.averageRate.toFixed(1)+' ★ · '+item.ratingCount+' đánh giá':'Chưa có đánh giá'} · Đã bán {item.soldCount}</p>
        <p className="text-2xl font-bold text-primary">{money(item.price)}</p>
        <fieldset disabled={busy}><legend className="text-sm mb-2">Phân loại</legend>
          <div className="flex flex-wrap gap-2">{rows.map(v=><button key={v.skuId} aria-pressed={item.skuId===v.skuId}
            className={item.skuId===v.skuId?'btn-primary btn-md':'btn-outline btn-md'} disabled={!v.stock}
            onClick={()=>{select(v);setQuantity(1);setError('');}}>{v.variant||'Mặc định'}</button>)}</div>
        </fieldset>
        <div className="flex items-center gap-2 text-sm">
          <label htmlFor="qty">Số lượng</label>
          <input id="qty" name="quantity" type="number" className="w-20 rounded-lg border border-border-subtle p-2 text-center"
            min={1} max={Math.min(item.stock,999)} step={1} value={quantity||''} onChange={e=>setQuantity(Number(e.target.value))} disabled={busy}/>
          <span className="text-ink-muted">Còn {item.stock}</span>
        </div>
        <fieldset disabled={busy||!Number.isInteger(quantity)||quantity<1||quantity>Math.min(item.stock,999)} className="flex flex-wrap gap-3 min-w-0">
          <button onClick={()=>add(false)} className="btn-outline btn-lg disabled:opacity-50"><ShoppingCart size={18}/>Thêm vào giỏ hàng</button>
          <button onClick={()=>add(true)} className="btn-primary btn-lg disabled:opacity-50">Mua ngay</button>
        </fieldset>
        <a className="btn-outline btn-md" href={'/messages?shop='+item.shopId}>Nhắn tin cho shop</a>
        {error&&<p role="alert" className="text-danger">{error}</p>}
      </div>
    </section>
    <a href={'/shop/'+item.shopId} className="card p-4 flex gap-2 items-center text-sm hover:text-primary"><Store size={18}/>{shopName(item)}<span className="ml-auto">Xem shop →</span></a>
    <section className="card p-4 space-y-3"><h2 className="font-semibold">Mô tả sản phẩm</h2><p className="text-sm whitespace-pre-line">{item.description}</p>
      <dl className="grid grid-cols-2 gap-2 text-sm break-words">{item.attributes.map(a=><div key={a.name}>
        <dt className="text-ink-muted">{a.name}</dt><dd><a className="text-primary"
          href={'/search?'+new URLSearchParams({attribute:a.name,value:a.value})}>{a.value}</a></dd></div>)}</dl>
      <p className="text-sm text-ink-muted">Khối lượng {item.weightGram.toLocaleString('vi-VN')} g</p></section>
    <ProductAI id={item.productId} signedIn={signedIn}/>
  </div>;
}
