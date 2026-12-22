'use client';
import {useEffect,useRef,useState} from 'react';
import {MapPin,Store,Truck,Wallet,CreditCard} from 'lucide-react';
import {AreaSelect,type Place} from './AreaSelect';
import type {SavedAddress} from '../profile/addresses/AddressBook';
import {type Item,type Payment,wrap,grid,money,shopName,request,explain,field,notice} from '../cart/shop';

type Quote={quote:string;subtotal:number;voucher:number;appliedCoin:number;balance:number;total:number;
  shippingFee:number;shippingSupport:number;
  allocated:{key:string;grandTotal:number;shippingFee:number;grams:number}[];lines:{id:string;skuId:string;price:number;quantity:number;productName:string}[];sufficient:boolean};
const methods=[
  {id:'COD',label:'Thanh toán khi nhận hàng',Icon:Truck},
  {id:'WALLET',label:'Ví V-Xu',Icon:Wallet},
  {id:'ONLINE',label:'Thanh toán online',Icon:CreditCard},
];
const cta='btn-primary btn-lg mt-4 w-full disabled:opacity-50';
function Amount({label,value}:{label:string;value:string}){
  return <div className="flex justify-between gap-2 text-sm"><dt className="text-ink-muted">{label}</dt><dd>{value}</dd></div>;
}
function Warning(){
  return <p className="text-sm mt-4 leading-relaxed text-ink" role="note">{notice}</p>;
}

export function Checkout({items,provinces,saved}:{items:Item[];provinces:Place[];saved:SavedAddress[]|null}){
  const [addressId,pick]=useState(saved?.find(row=>row.isDefault)?.id??'');
  const selected=saved?.find(row=>row.id===addressId);
  const [manual,setArea]=useState({provinceId:0,districtId:0,wardId:0});
  const shippingAddress=selected?.region??manual;
  const [method,choose]=useState('COD');
  const [code,setCode]=useState('');
  const [coin,setCoin]=useState('');
  const [retry,refresh]=useState(0);
  const [quote,update]=useState<Quote>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const key=useRef('');
  const lock=useRef(false);
  const ids=items.map(i=>i.id).join(',');
  const params={paymentMethod:method,cartItemIds:ids.split(','),discountCode:code.trim(),coin:Number(coin),shippingAddress,
    ...(selected?{addressId:selected.id,addressVersion:selected.version}:{})};
  const options=JSON.stringify(params);
  const [confirmed,setConfirmed]=useState('');
  const current=confirmed===options?quote:undefined;
  useEffect(()=>{
    let active=true;
    setLoading(true);setError('');update(undefined);
    if(!shippingAddress.wardId){setLoading(false);return;}
    const timer=setTimeout(async()=>{
      try{
        const result:Quote=await request({action:'quote',...JSON.parse(options)});
        if(!active)return;
        if(!items.every(i=>result.lines.some(l=>l.id===i.id&&i.skuId===l.skuId&&i.quantity===l.quantity&&i.price===l.price&&i.name===l.productName)))
          throw new Error('Giỏ hàng đã thay đổi. Vui lòng quay lại kiểm tra.');
        update(result);setConfirmed(options);
      }catch(e){if(active)setError(explain(e));}
      finally{if(active)setLoading(false);}
    },300);
    return ()=>{active=false;clearTimeout(timer);};
  },[options,retry,items,shippingAddress.wardId]);
  async function place(form:HTMLFormElement){
    if(lock.current||!current?.sufficient||loading)return;
    lock.current=true;setBusy(true);setError('');
    try{
      key.current ||= crypto.randomUUID();
      const data=new FormData(form);
      const receiver=Object.fromEntries(['name','phone','address','note'].map(k=>[k,String(data.get(k)??'').trim()]));
      if(selected)Object.assign(receiver,{name:selected.name,phone:selected.phone,address:selected.street});
      const result=await request({...params,intent:'place',key:key.current,receiver,quote:current.quote},'fulfillment');
      location.replace('/payment?job='+encodeURIComponent(result.id));
    }catch(e){setError(explain(e));setBusy(false);lock.current=false;}
  }
  return <div className={wrap}>
    <a className="text-sm text-primary" href="/cart">← Giỏ hàng</a>
    <h1 className="text-2xl font-semibold">Thanh toán</h1>
    <form className={grid} onSubmit={e=>{e.preventDefault();void place(e.currentTarget);}}>
      <fieldset disabled={busy} className="space-y-4 min-w-0">
        <section className="card p-4 space-y-3">
          <h2 className="flex items-center gap-2 font-semibold"><MapPin className="text-primary" size={19}/>Địa chỉ nhận hàng</h2>
          {saved&&<a href="/profile/addresses" className="text-primary text-sm inline-block">Quản lý sổ địa chỉ</a>}
          {!!saved?.length&&<label className="block text-sm min-w-0">Chọn địa chỉ
            <select name="savedAddress" value={addressId} className={field} onChange={e=>pick(e.target.value)}>
              {saved.map(a=><option key={a.id} value={a.id}>{a.isDefault?'Mặc định · ':''}{a.name} · {a.full}</option>)}
              <option value="">Nhập địa chỉ khác</option>
            </select></label>}
          {selected&&<div className="text-sm space-y-2 break-words"><p>{selected.name} · {selected.phone}</p><p>{selected.full}</p></div>}
          <fieldset hidden={!!selected} disabled={!!selected} className="space-y-3 min-w-0">
          <div className="grid sm:grid-cols-2 gap-3 text-sm">
            <label>Họ và tên<input className={field} name="name" autoComplete="name" required maxLength={100}/></label>
            <label>Số điện thoại<input name="phone" className={field} type="tel" autoComplete="tel" required
              pattern="(0|[+]84)[0-9]{9}" title="Số điện thoại 10 chữ số bắt đầu bằng 0 hoặc dùng mã +84"/></label>
          </div>
          <AreaSelect provinces={provinces} value={shippingAddress} onChange={setArea}/>
          <label className="text-sm block">Số nhà, tên đường<input className={field} name="address" autoComplete="street-address" required maxLength={400}/></label>
          </fieldset>
          <label className="text-sm block">Ghi chú giao hàng<input className={field} name="note" maxLength={300} placeholder="Không bắt buộc"/></label>
        </section>
        {[...new Set(items.map(i=>i.shopId))].map(shop=>{
          const group=items.filter(i=>i.shopId===shop);
          const part=current?.allocated.find(a=>a.key===shop);
          return <section key={shop} className="card p-4 space-y-3">
            <h2 className="flex gap-2 items-center font-semibold"><Store size={18}/>{shopName(group[0])}</h2>
            {group.map(i=><div key={i.id} className="flex flex-wrap justify-between gap-2 border-t border-border-subtle pt-3 text-sm">
              <div><p className="font-medium">{i.name}</p><p className="text-ink-muted">{i.variant} · {money(i.price)} × {i.quantity}</p></div>
              <span>{money(i.price*i.quantity)}</span></div>)}
            {part&&<div className="text-right text-sm space-y-1">
              <p className="text-ink-muted">Giao tiêu chuẩn · {part.grams.toLocaleString('vi-VN')} g · {money(part.shippingFee)}</p>
              <p>Tổng đơn sau giảm <strong>{money(part.grandTotal)}</strong></p></div>}
          </section>;
        })}
        <section className="card p-4 grid sm:grid-cols-2 gap-4 text-sm">
          <label>Mã giảm giá<input className={field} name="voucher" maxLength={100} value={code}
            onChange={e=>setCode(e.target.value)} placeholder="Nhập mã giảm giá"/></label>
          <label>Dùng V-Xu<input className={field} type="number" name="coin" min={0} max={100000000} step={1}
            value={coin} onChange={e=>setCoin(e.target.value)} placeholder="0"/>
            {current&&<span className="block mt-1 text-xs text-ink-muted">Số dư {current.balance.toLocaleString('vi-VN')} xu</span>}</label>
        </section>
        <section className="card p-4 space-y-3">
          <h2 className="font-semibold">Phương thức thanh toán</h2>
          {methods.map(({id,label,Icon})=><label className="flex gap-3 items-center text-sm cursor-pointer" key={id}>
            <input type="radio" name="method" value={id} checked={id===method} onChange={()=>choose(id)}/>
            <Icon size={18}/>{label}</label>)}
        </section>
      </fieldset>
      <aside className="card p-4 lg:sticky lg:top-20">
        <h2 className="font-semibold mb-3">Chi tiết thanh toán</h2>
        <dl className="space-y-2" aria-live="polite">
          <Amount label="Tạm tính" value={money(items.reduce((s,i)=>s+i.quantity*i.price,0))}/>
          <Amount label="Phí vận chuyển" value={current?money(current.shippingFee+current.shippingSupport):'—'}/>
          {!!current?.shippingSupport&&<Amount label="Hỗ trợ vận chuyển" value={money(-current.shippingSupport)}/>}
          <Amount label="Giảm giá" value={current?money(-current.voucher||0):'—'}/>
          <Amount label="V-Xu" value={current?money(-current.appliedCoin||0):'—'}/>
          <div className="flex flex-wrap gap-2 items-center justify-between border-t border-border-subtle pt-3">
            <dt className="font-semibold">Tổng thanh toán</dt><dd className="font-bold text-primary text-lg">{current?money(current.total):'—'}</dd>
          </div>
        </dl>
        {!shippingAddress.wardId?<p role="status" className="text-sm mt-2">Chọn khu vực nhận hàng để tính phí vận chuyển.</p>:
          loading&&<p role="status" className="text-sm mt-2">Đang tính lại…</p>}
        <p className="mt-2 text-xs text-ink-muted">Hỗ trợ tối đa 30.000 ₫ phí vận chuyển cho mỗi shop có tiền hàng từ 500.000 ₫.</p>
        {current&&!current.sufficient&&<p role="alert" className="text-danger mt-2">Số dư ví không đủ. <a href="/finance" className="underline">Nạp xu</a></p>}
        {error&&<p className="text-danger mt-3 text-sm" role="alert">{error} <button type="button" className="underline" onClick={()=>refresh(n=>n+1)}>Tính lại</button></p>}
        <Warning/>
        <button className={cta} disabled={!current?.sufficient||busy||loading||!!error}>{busy?'Đang đặt hàng…':'Đặt hàng'}</button>
      </aside>
    </form>
  </div>;
}

export function Receipt({initial}:{initial:Payment}){
  const [data,set]=useState(initial);
  const [error,setError]=useState('');
  const [busy,wait]=useState(false);
  const [slow,show]=useState(false);
  const lock=useRef(false);
  const path='cart?job='+encodeURIComponent(data.id);
  const pending=data.state==='PENDING';
  useEffect(()=>{
    if(!pending)return;
    let active=true,n=0;
    let timer:ReturnType<typeof setTimeout>;
    async function check(){
      try{
        const next:Payment=await request(undefined,path);
        if(!active)return;
        set(next);
        if(next.state==='PENDING'&&++n<12)timer=setTimeout(check,1800);
        else if(next.state==='PENDING')show(true);
      }catch(e){if(active){show(true);setError(explain(e));}}
    }
    timer=setTimeout(check,800);
    return ()=>{active=false;clearTimeout(timer);};
  },[pending,path]);
  async function pay(){
    if(lock.current)return;
    lock.current=true;wait(true);setError('');
    try{
      await request({action:'pay',id:data.id,amount:data.amount});
      set(await request(undefined,path));
    }catch(e){setError(explain(e));}
    finally{wait(false);lock.current=false;}
  }
  const title=pending?'Đang xử lý đơn hàng':data.state==='CANCELLED'?'Đã hủy đơn':
    data.canPay?'Chờ thanh toán online':data.orders.every(o=>o.paymentStatus==='SUCCESS')?'Đã thanh toán':'Đã đặt hàng';
  return <div className="container-page py-8">
    <section className="card p-5 space-y-4 max-w-xl mx-auto">
      <h1 className="text-xl font-semibold" aria-live="polite">{title}</h1>
      {data.orders.map(o=><a href={'/profile/orders/'+o.id} key={o.id} className="flex flex-wrap justify-between gap-2 border-b border-border-subtle pb-3">
        <span className="text-primary underline">{o.code}</span><span>{o.status==='CANCELLED'?'Đã hủy':money(o.grandTotal)}</span></a>)}
      {pending&&<p role="status">Bạn có thể theo dõi tiến độ trong giỏ hàng.</p>}
      {data.canPay&&<div>
        <strong>Tổng thanh toán · {money(data.amount)}</strong>
        <Warning/><button className={cta} disabled={busy||!!error} onClick={pay}>{busy?'Đang xác nhận…':'Xác nhận thanh toán'}</button>
      </div>}
      {error&&<p role="alert" className="text-danger">{error}</p>}
      {(slow||error)&&<a className="underline" href={'/payment?job='+data.id}>Kiểm tra lại</a>}
      <div className="flex flex-wrap gap-3"><a className="btn-outline btn-md" href="/cart">Về giỏ hàng</a>
        <a className="btn-primary btn-md" href="/profile/orders">Đơn hàng của tôi</a></div>
    </section>
  </div>;
}
