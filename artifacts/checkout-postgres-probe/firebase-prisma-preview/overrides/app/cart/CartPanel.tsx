'use client';
import {useState,useRef} from 'react';
import {Package,Store,ShoppingCart,Minus,Plus,Trash2} from 'lucide-react';
import {type Cart,type Item,grid,wrap,shopName,money,request,explain} from './shop';

const available=(item:Item)=>item.active&&item.quantity<=item.stock;
const button='rounded-lg border border-border-subtle p-2 hover:text-primary disabled:opacity-40';
export function CartPanel({initial}:{initial:Cart}){
  const [data,setData]=useState(initial);
  const [selected,pick]=useState(initial.items.filter(available).map(i=>i.id).slice(0,20));
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const picked=data.items.filter(i=>selected.includes(i.id)&&available(i));
  const count=picked.reduce((s,i)=>s+i.quantity,0);
  const offers=data.offers.filter(i=>!data.items.some(line=>line.skuId===i.skuId));
  async function change(command:object){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try{
      const next:Cart=await request(command);
      pick(next.items.filter(i=>available(i)&&(selected.includes(i.id)||!data.items.some(old=>old.id===i.id))).map(i=>i.id).slice(0,20));
      setData(next);
    }catch(e){setError(explain(e));}
    finally{setBusy(false);lock.current=false;}
  }
  const set=(i:Item,quantity:number)=>change({action:'set',id:i.id,previous:i.quantity,quantity});
  const choices=data.items.filter(available).slice(0,20);
  return <div className={wrap}>
    <h1 className="text-2xl font-semibold">Giỏ hàng</h1>
    {data.open.map(p=><a className="card p-4 flex flex-wrap justify-between gap-2 text-primary" key={p.id} href={'/payment?job='+p.id}>
      <span>{p.state==='READY'?'Tiếp tục thanh toán':'Theo dõi đơn đang xử lý'}</span>{p.amount!==null&&<strong>{money(p.amount)}</strong>}
    </a>)}
    {error&&<p className="text-danger" role="alert">{error} <a className="underline" href="/cart">Tải lại</a></p>}
    <div className={grid}>
      <div className="space-y-3 min-w-0">
        {!data.items.length?<div className="card p-8 text-center">
          <ShoppingCart className="mx-auto text-ink-muted mb-3"/><h2 className="font-semibold">Giỏ hàng trống</h2>
          <a className="text-sm text-primary underline" href="/search">Xem sản phẩm</a>
        </div>:<label className="card p-4 flex items-center gap-3 text-sm">
          <input type="checkbox" disabled={busy||!choices.length} checked={!!choices.length&&picked.length===choices.length}
            onChange={e=>pick(e.target.checked?choices.map(i=>i.id):[])}/>Chọn tất cả ({choices.length})
        </label>}
        {[...new Set(data.items.map(i=>i.shopId))].map(shopId=>{
          const group=data.items.filter(i=>i.shopId===shopId);
          return <section key={shopId} className="card">
            <h2 className="flex items-center gap-2 font-semibold p-4"><Store size={18}/>{shopName(group[0])}</h2>
            {group.map(i=><div key={i.id} className="border-t border-border-subtle flex flex-wrap items-center gap-3 p-4">
              <input aria-label={'Chọn '+i.name} type="checkbox" checked={picked.includes(i)}
                disabled={busy||!available(i)||(!selected.includes(i.id)&&selected.length>=20)}
                onChange={e=>pick(e.target.checked?[...selected,i.id]:selected.filter(x=>x!==i.id))}/>
              <Package size={32} className="text-ink-muted"/>
              <div className="flex-1 min-w-32 text-sm"><a className="font-medium break-words hover:text-primary" href={'/product/'+i.productId}>{i.name}</a>
                <p className="text-ink-muted">{i.variant} · {money(i.price)}</p>
                {!available(i)&&<span className="text-danger">{i.active?'Còn '+i.stock+' sản phẩm':'Tạm ngừng bán'}</span>}
              </div>
              <div className="flex items-center gap-2">
                <button className={button} aria-label="Giảm số lượng" disabled={busy||i.quantity<=1||!i.stock} onClick={()=>set(i,Math.min(i.quantity-1,i.stock))}><Minus size={16}/></button>
                <span className="min-w-6 text-center">{i.quantity}</span>
                <button className={button} aria-label="Tăng số lượng" disabled={busy||!i.active||i.quantity>=Math.min(i.stock,999)} onClick={()=>set(i,i.quantity+1)}><Plus size={16}/></button>
              </div>
              <strong className="text-primary text-sm">{money(i.quantity*i.price)}</strong>
              <button aria-label="Xóa sản phẩm" disabled={busy} className="text-ink-muted p-2 hover:text-danger" onClick={()=>set(i,0)}><Trash2 size={18}/></button>
            </div>)}
          </section>;
        })}
        {offers.length>0&&<section className="card p-4 space-y-3">
          <h2 className="font-semibold">Có thể bạn quan tâm</h2>
          {offers.map(o=><div key={o.skuId} className="border-t border-border-subtle pt-3 flex flex-wrap gap-3 items-center">
            <Package className="text-ink-muted"/><div className="flex-1 text-sm min-w-32"><a className="hover:text-primary" href={'/product/'+o.productId}>{o.name}</a>
              <p className="text-xs text-ink-muted">{shopName(o)} · {o.variant}</p><strong>{money(o.price)}</strong></div>
            <button className="btn-outline btn-md" disabled={busy} onClick={()=>change({action:'add',skuId:o.skuId})}>Thêm vào giỏ</button>
          </div>)}
        </section>}
      </div>
      <aside className="card p-4 space-y-4 lg:sticky lg:top-20">
        <h2 className="font-semibold">Tóm tắt đơn hàng</h2>
        <p className="flex justify-between gap-2 text-sm">Tạm tính ({count} sản phẩm)<strong className="text-primary">{money(picked.reduce((s,i)=>s+i.price*i.quantity,0))}</strong></p>
        <button className="btn-primary btn-lg w-full disabled:opacity-50" disabled={!count||busy}
          onClick={()=>location.assign('/payment?items='+picked.map(i=>i.id).join(','))}>Mua hàng ({count})</button>
      </aside>
    </div>
  </div>;
}
