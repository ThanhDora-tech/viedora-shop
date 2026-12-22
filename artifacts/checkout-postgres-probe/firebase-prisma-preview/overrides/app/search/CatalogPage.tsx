import {Package,Search,Store} from 'lucide-react';
import {notFound} from 'next/navigation';
import {catalog,ApiError} from '../../lib/prisma-preview/backend.mjs';
import {portal} from '../../lib/firebase-preview';
import {type Item,money,shopName,wrap,field} from '../cart/shop';

import type {Options} from '../inventory/ProductDetails';
export type Filters={q?:string;sort?:string;max?:string;page?:string;category?:string;brand?:string;attribute?:string;value?:string};
export async function CatalogPage({shop,query}:{shop?:string;query:Filters}){
  const {q='',max='',sort='new',page='1',category='',brand='',attribute='',value=''}=query;
  const base=shop?'/shop/'+shop:'/search';
  let result:{rows:(Item&{image?:string})[];more:boolean;options:Options;info?:{name:string;description:string};
    featured:{productId:string;name:string;shop:string;shopId:string;image:string|null;price:number;position:number}[]};
  try{
    result=await catalog(portal,{shop,q,max:max||undefined,sort,page,category:category||undefined,brand:brand||undefined,
      attribute:attribute||undefined,value:value||undefined});
  }catch(e){
    if(e instanceof ApiError&&e.status===400)return <div className={wrap}>Bộ lọc không hợp lệ. <a href="/search" className="underline">Xem sản phẩm</a></div>;
    throw e;
  }
  const {rows,more}=result;
  if(shop&&!result.info)notFound();
  const href=(n:number)=>base+'?'+new URLSearchParams({q,sort,max,page:String(n),category,brand,attribute,value});
  const {categories,brands,attributes}=result.options;
  return <div className={wrap}>
    {!!result.featured?.length&&<section aria-label="Sản phẩm nổi bật" className="space-y-3">
      <h2 className="text-xl font-semibold">Sản phẩm nổi bật</h2>
      <div className="flex gap-3 overflow-x-auto pb-2 snap-x">
        {result.featured.map(p=><article className="card w-44 sm:w-56 shrink-0 snap-start overflow-hidden" key={p.productId}>
          <a className="block hover:text-primary" href={'/product/'+p.productId}>
            {p.image?.startsWith('/api/firebase-preview/product-image?id=')?
              <img className="aspect-[5/3] object-contain bg-surface-muted w-full" src={p.image} alt=""/>:
              <div className="aspect-[5/3] grid place-items-center bg-surface-muted text-ink-muted"><Package size={42} strokeWidth={1.2}/></div>}
            <div className="p-3 pb-1 space-y-1">
              <span className="text-xs text-ink-muted">Quảng bá · Vị trí {p.position}</span>
              <h3 className="line-clamp-2 text-sm font-medium break-words">{p.name}</h3>
              <strong className="text-primary">{money(p.price)}</strong>
            </div>
          </a>
          <a href={'/shop/'+p.shopId} className="block px-3 pb-3 text-xs text-ink-muted truncate hover:text-primary">{p.shop}</a>
        </article>)}
      </div>
    </section>}
    {shop&&<a className="text-primary text-sm" href="/search">← Tất cả sản phẩm</a>}
    <h1 className="text-xl font-semibold break-words">{result.info?.name??'Tất cả sản phẩm'}</h1>
    {shop&&<a className="btn-outline btn-md" href={'/messages?shop='+shop}>Nhắn tin cho shop</a>}
    {result.info?.description&&<p className="text-sm text-ink-muted whitespace-pre-line break-words">{result.info.description}</p>}
    <form action={base} className="card p-4 grid sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto] gap-3 items-end text-sm">
      <label>Tìm sản phẩm<input className={field} type="search" name="q" maxLength={100} defaultValue={q} placeholder="Tên sản phẩm, cửa hàng hoặc phân loại"/></label>
      <label>Giá tối đa (₫)<input className={field} type="number" name="max" min={0} max={1000000000} defaultValue={max} placeholder="Không giới hạn"/></label>
      <label>Sắp xếp<select className={field} name="sort" defaultValue={sort}>
        <option value="new">Mới nhất</option><option value="sold">Bán chạy</option><option value="low">Giá thấp đến cao</option><option value="high">Giá cao đến thấp</option>
      </select></label>
      <button className="btn-primary btn-md"><Search size={16}/>Tìm kiếm</button>
      {!!categories.length&&<label>Danh mục<select name="category" className={field} defaultValue={category}>
        <option value="">Tất cả danh mục</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      {!!brands.length&&<label>Thương hiệu<select name="brand" className={field} defaultValue={brand}>
        <option value="">Tất cả thương hiệu</option>{brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
      {!!attributes.length&&<><label>Thuộc tính<select name="attribute" className={field} defaultValue={attribute}>
        <option value="">Tất cả thuộc tính</option>{attributes.map(a=><option key={a.id}>{a.name}</option>)}</select></label>
        <label>Giá trị<input className={field} name="value" defaultValue={value} maxLength={120} placeholder="Ví dụ cotton"/></label></>}
      {(q||max||brand||category||attribute||value)&&<a href={base} className="text-primary">Xóa bộ lọc</a>}
    </form>
    {!rows.length?<section className="card p-8 text-center"><h2 className="font-semibold mb-3">Không tìm thấy sản phẩm</h2>
      <a href={base} className="text-primary">Xóa bộ lọc</a></section>:
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
        {rows.map(p=><article className="card overflow-hidden min-w-0" key={p.productId}>
          <a href={'/product/'+p.productId} className="block hover:text-primary">
            {p.image?.startsWith('/api/firebase-preview/product-image?id=')?
              <img loading="lazy" className="aspect-[5/3] w-full object-contain bg-surface-muted" src={p.image} alt=""/>:
              <div className="aspect-[5/3] bg-surface-muted grid place-items-center text-ink-muted" aria-label="Chưa có ảnh"><Package size={42} strokeWidth={1.2}/></div>}
            <div className="p-3 pb-1"><h2 className="text-sm font-medium line-clamp-2">{p.name}</h2>
              <strong className="text-primary">{money(p.price)}</strong></div>
          </a>
          <a href={'/shop/'+p.shopId} className="flex gap-1 items-center p-3 pt-1 text-xs text-ink-muted hover:text-primary"><Store size={14}/>{shopName(p)}</a>
        </article>)}
      </div>}
    <nav aria-label="Trang kết quả" className="flex justify-center items-center gap-4 text-sm">
      {Number(page)>1&&<a href={href(Number(page)-1)} className="btn-outline btn-md">Trang trước</a>}
      {!!rows.length&&<span>Trang {page}</span>}
      {more&&<a href={href(Number(page)+1)} className="btn-outline btn-md">Trang sau</a>}
    </nav>
  </div>;
}
