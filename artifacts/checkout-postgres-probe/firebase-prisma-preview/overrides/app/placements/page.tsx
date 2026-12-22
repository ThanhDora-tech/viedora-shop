'use client';
import {useEffect,useRef,useState} from 'react';
import {Megaphone,RefreshCw} from 'lucide-react';
import {field,money,wrap} from '../cart/shop';

type Row={id:string;position:number;product:string;shop:string;amount:number;durationDays:number;
  startsAt:string;endsAt:string;status:'ACTIVE'|'EXPIRED'|'CANCELLED';cancelReason:string|null;cancelledAt:string|null};
type Info={owner:boolean;limit:number;available:number;daily:number;durations:number[];balance:number|null;
  products:{id:string;name:string}[];rows:Row[]};
const api='/api/firebase-preview/placements';
const labels={ACTIVE:'Đang chạy',EXPIRED:'Đã hết hạn',CANCELLED:'Đã hủy'};
const date=(s:string)=>new Date(s).toLocaleString('vi-VN',{dateStyle:'short',timeStyle:'short'});
import {budgetMessages} from '../../lib/budget-messages';
const messages:Record<string,string>={
  ...budgetMessages,
  permission:'Tài khoản chưa có quyền quản lý quảng bá.',
  shop:'Shop chưa được duyệt hoặc đang tạm khóa.',
  'placement-input':'Kiểm tra sản phẩm, thời hạn hoặc lý do hủy.',
  'placement-price':'Giá đã thay đổi. Hãy kiểm tra lại trước khi mua.',
  'placement-full':'Đã hết vị trí quảng bá.',
  'placement-product':'Sản phẩm không còn đủ điều kiện quảng bá.',
  'placement-key':'Yêu cầu trước đã được xử lý với lựa chọn khác. Hãy tải lại trang.',
  'placement-active':'Shop đang có một vị trí quảng bá.',
  'placement-ended':'Vị trí này đã hết hạn hoặc đã hủy.',
  placement:'Không tìm thấy vị trí quảng bá.',
  balance:'Số dư khả dụng của shop chưa đủ.'
};
export default function Placements(){
  const [info,setInfo]=useState<Info>();
  const [choice,choose]=useState('');
  const [days,setDays]=useState(1);
  const [confirmed,setConfirmed]=useState(false);
  const [cancel,setCancel]=useState('');
  const [reason,setReason]=useState('');
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const lock=useRef(false),key=useRef(''),generation=useRef(0);
  const active=info?.rows.some(r=>r.status==='ACTIVE');
  const amount=(info?.daily??0)*days;
  const product=info?.products.find(p=>p.id===choice);
  function reset(){
    setConfirmed(false);setCancel('');setReason('');setNotice('');setError('');key.current='';
  }
  async function load(){
    const n=++generation.current;
    try{
      const response=await fetch(api,{cache:'no-store'});
      if(n!==generation.current)return;
      if(response.status===401){location.replace('/firebase-preview');return;}
      const data=await response.json();
      if(n!==generation.current)return;
      if(!response.ok){setInfo(undefined);setError(messages[data.error]??'Chưa tải được dữ liệu.');return;}
      setInfo(data);
    }catch{if(n===generation.current)setError('Chưa thể cập nhật vị trí. Hãy kiểm tra kết nối và tải lại.');}
  }
  useEffect(()=>{void load();return ()=>{generation.current++;};},[]);
  useEffect(()=>{
    const first=info?.rows.filter(r=>r.status==='ACTIVE').map(r=>Date.parse(r.endsAt)).sort((a,b)=>a-b)[0];
    if(!first)return;
    const timer=setTimeout(()=>{if(!lock.current){reset();void load();}},Math.max(1500,first-Date.now()+300));
    return ()=>clearTimeout(timer);
  },[info]);
  async function execute(action:'buy'|'cancel'){
    if(lock.current)return;
    lock.current=true;generation.current++;setBusy(true);setError('');setNotice('');
    try{
      key.current ||= crypto.randomUUID();
      const body=action==='buy'?{action,key:key.current,productId:choice,durationDays:days,quotedAmount:amount}:
        {action,id:cancel,reason};
      const response=await fetch(api,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      if(response.status===401){location.replace('/firebase-preview');return;}
      const data=await response.json();
      if(!response.ok){
        if(response.status===403)setInfo(undefined);
        setError(messages[data.error]??'Chưa xác nhận được kết quả. Hãy tải lại danh sách.');
        if(response.status===409){setConfirmed(false);await load();}
        return;
      }
      reset();choose('');
      setNotice(data.replayed?'Yêu cầu đã được xử lý trước đó.':action==='buy'?'Đã mua vị trí quảng bá.':'Đã hủy quảng bá. Phí đã trừ không được hoàn lại.');
      await load();
    }catch{setError('Chưa nhận được kết quả. Tải lại để kiểm tra trước khi tạo yêu cầu khác.');}
    finally{lock.current=false;setBusy(false);}
  }
  return <div className={wrap+' max-w-4xl'}>
    <div className="flex gap-3 items-center">
      <Megaphone className="text-primary shrink-0" size={24}/><h1 className="text-2xl font-semibold">Quảng bá sản phẩm</h1>
      <button aria-label="Tải lại" className="btn-outline btn-md ml-auto" disabled={busy} onClick={()=>{reset();void load();}}><RefreshCw size={16}/></button>
    </div>
    {error&&<p role="alert" className="card p-4 text-danger">{error}</p>}
    {notice&&<p role="status" className="card p-4">{notice}</p>}
    {!info&&!error&&<p>Đang tải vị trí…</p>}
    {info&&<>
      <section className="card p-4 grid gap-3 sm:grid-cols-3 text-sm">
        <div>Vị trí còn trống<strong className="block text-xl mt-1">{info.available} / {info.limit}</strong></div>
        <div>Phí mỗi ngày<strong className="block text-xl mt-1">{money(info.daily)}</strong></div>
        {!info.owner&&<div>Số dư khả dụng<strong className="block text-xl mt-1 text-primary">{money(info.balance??0)}</strong></div>}
      </section>
      {!info.owner&&<section className="card p-4 md:p-6 space-y-4 text-sm">
        <h2 className="text-lg font-semibold">Sản phẩm nổi bật trên trang chủ</h2>
        <p>Mỗi shop có một vị trí. Hệ thống chọn vị trí trống đầu tiên và bắt đầu ngay sau khi mua. Sản phẩm hết hàng, bị ẩn hoặc ngừng bán sẽ tạm ngừng hiển thị. Thời hạn vẫn tiếp tục tính.</p>
        {active?<p>Shop đang có một vị trí quảng bá. Bạn có thể xem hoặc hủy ở danh sách bên dưới.</p>:
          !info.available?<p>Đã hết vị trí quảng bá.</p>:
          !info.products.length?<a className="text-primary" href="/inventory">Mở bán sản phẩm trong kho để bắt đầu</a>:
          <form onSubmit={e=>{e.preventDefault();if(confirmed)void execute('buy');else setConfirmed(true);}}>
            <fieldset disabled={busy} className="space-y-4 min-w-0">
              <label className="block">Sản phẩm<select name="product" required className={field} value={choice}
                onChange={e=>{reset();choose(e.target.value);}}>
                <option value="">Chọn sản phẩm đang bán</option>{info.products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
              </select></label>
              <fieldset><legend className="mb-2">Thời hạn</legend>
                <div className="grid grid-cols-3 gap-2">{info.durations.map(n=>
                  <label key={n} className={'rounded-lg border p-2 cursor-pointer '+(days===n?'border-primary text-primary':'border-border-subtle')}>
                    <input type="radio" name="days" value={n} checked={days===n} onChange={()=>{reset();setDays(n);}}/> {n} ngày
                    <strong className="block mt-1">{money(n*info.daily)}</strong>
                  </label>)}</div>
              </fieldset>
              <p>Phí trừ vào số dư thử của shop. Hủy dừng quảng bá ngay và không hoàn phí.</p>
              {amount>(info.balance??0)&&<p className="text-danger">{messages.balance}</p>}
              {confirmed&&product&&<p className="rounded-lg bg-surface-muted p-3 break-words">Quảng bá <strong>{product.name}</strong> trong {days} ngày. Sau khi trừ {money(amount)}, số dư còn {money((info.balance??0)-amount)}.</p>}
              <div className="flex gap-2 flex-wrap">
                <button className="btn-primary btn-md disabled:opacity-50" disabled={!product||amount>(info.balance??0)}>
                  {busy?'Đang xử lý…':confirmed?'Xác nhận mua':'Kiểm tra chi phí'}</button>
                {confirmed&&<button type="button" className="btn-outline btn-md" onClick={reset}>Quay lại</button>}
              </div>
            </fieldset>
          </form>}
      </section>}
      <h2 className="text-lg font-semibold">{info.owner?'Vị trí của các shop':'Lịch sử quảng bá'}</h2>
      {!info.rows.length&&<p className="card p-4">Chưa có vị trí quảng bá.</p>}
      {info.rows.map(r=><article key={r.id} className="card p-4 space-y-2 text-sm break-words">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>Vị trí {r.position} · {r.product}</strong>
          <span className={r.status==='ACTIVE'?'text-primary':'text-ink-muted'}>{labels[r.status]}</span>
        </div>
        {info.owner&&<p>{r.shop}</p>}
        <p>{r.durationDays} ngày · {money(r.amount)} · {date(r.startsAt)} – {date(r.endsAt)}</p>
        {r.cancelledAt&&<p>Đã hủy lúc {date(r.cancelledAt)} · {r.cancelReason}</p>}
        {r.status==='ACTIVE'&&(cancel===r.id?
          <form className="space-y-3" onSubmit={e=>{e.preventDefault();void execute('cancel');}}>
            <label className="block">Lý do hủy<textarea className={field} name="reason" required minLength={3} maxLength={1000}
              disabled={busy} value={reason} onChange={e=>setReason(e.target.value)}/></label>
            <p>Vị trí sẽ ngừng hiển thị ngay. Phí {money(r.amount)} không được hoàn lại.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-outline btn-md" disabled={busy} onClick={reset}>Giữ quảng bá</button>
              <button className="btn-primary btn-md" disabled={busy||reason.trim().length<3}>Xác nhận hủy</button>
            </div>
          </form>:<button disabled={busy} className="text-danger" onClick={()=>{reset();setCancel(r.id);}}>Hủy quảng bá</button>)}
      </article>)}
    </>}
  </div>;
}
