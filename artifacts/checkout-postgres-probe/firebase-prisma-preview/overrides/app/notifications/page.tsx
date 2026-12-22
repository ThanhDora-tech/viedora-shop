'use client';
import {useEffect,useRef,useState} from 'react';
import {Bell,Check,MessageCircle,Package,RefreshCw,Store} from 'lucide-react';
import {loginPath} from '../../lib/return-path';
import {wrap} from '../cart/shop';

type Notice={id:string;kind:string;href:string;createdAt:string;readAt:string|null};
type Inbox={items:Notice[];unread:number;older:boolean};
const titles:Record<string,string>={
  message:'Bạn có tin nhắn mới',
  'order-placed':'Đơn hàng mới được tạo',
  'order-confirmed':'Đơn hàng đã được xác nhận',
  'order-shipping':'Đơn hàng đang được giao',
  'order-completed':'Đơn hàng đã hoàn tất',
  'order-cancelled':'Đơn hàng đã hủy',
  'order-refunded':'Đơn hàng đã hoàn tiền',
  'payment-success':'Thanh toán đã được ghi nhận',
  'payment-failed':'Thanh toán không thành công',
  'payment-refund_pending':'Đang xử lý hoàn tiền',
  'payment-refunded':'Đã ghi nhận hoàn tiền',
  'merchant-submit':'Có hồ sơ bán hàng chờ duyệt',
  'merchant-approve':'Hồ sơ bán hàng đã được duyệt',
  'merchant-reject':'Hồ sơ bán hàng bị từ chối',
  'merchant-suspend':'Cửa hàng đã tạm khóa',
  'merchant-resume':'Cửa hàng đã hoạt động trở lại'
};
const api='/api/firebase-preview/notifications';
const timestamp=(value:string)=>new Date(value).toLocaleString('vi-VN',
  {hour:'2-digit',minute:'2-digit',day:'2-digit',month:'2-digit',year:'numeric'});

export default function Notifications(){
  const [data,setData]=useState<Inbox>();
  const [unread,setUnread]=useState(false);
  const [before,setBefore]=useState('');
  const [refresh,setRefresh]=useState(0);
  const [error,setError]=useState('');
  const [problem,setProblem]=useState('');
  const [saving,setSaving]=useState('');
  const generation=useRef(0),pending=useRef(false);
  function reload(){setRefresh(v=>v+1);}
  function showPage(cursor='',onlyUnread=unread){
    generation.current++;setData(undefined);setProblem('');setError('');
    setBefore(cursor);setUnread(onlyUnread);reload();
  }
  function restricted(status:number){
    if(status!==401&&status!==403)return false;
    generation.current++;setData(undefined);setProblem('');
    if(status===401)location.replace(loginPath('/notifications'));
    setError(status===401?'Phiên đã hết hạn.':'Tài khoản này không có quyền xem thông báo riêng.');
    return true;
  }
  useEffect(()=>{
    let active=true;
    const abort=new AbortController();
    async function load(){
      if(!active||pending.current||document.hidden)return;
      const current=++generation.current;
      const params=new URLSearchParams();
      if(before)params.set('before',before);
      if(unread)params.set('unread','1');
      try{
        const response=await fetch(api+'?'+params,{cache:'no-store',signal:abort.signal});
        if(!active||generation.current!==current||restricted(response.status))return;
        if(!response.ok)throw Error();
        const result=await response.json();
        if(!active||generation.current!==current)return;
        setData(result);setError('');
      }catch{
        if(active&&generation.current===current)setError('Chưa cập nhật được thông báo. Hãy kiểm tra kết nối và tải lại.');
      }
    }
    const reconnect=()=>{
      if(before){setData(undefined);setBefore('');}
      else void load();
    };
    const clear=()=>{generation.current++;setData(undefined);};
    void load();
    const timer=setInterval(load,15000);
    window.addEventListener('online',reconnect);
    window.addEventListener('pageshow',load);
    window.addEventListener('pagehide',clear);
    document.addEventListener('visibilitychange',load);
    return ()=>{
      active=false;abort.abort();clearInterval(timer);
      window.removeEventListener('online',reconnect);
      window.removeEventListener('pageshow',load);
      window.removeEventListener('pagehide',clear);
      document.removeEventListener('visibilitychange',load);
    };
  },[unread,before,refresh]);
  async function mark(id:string){
    if(pending.current)return;
    pending.current=true;generation.current++;setSaving(id);setProblem('');
    try{
      const response=await fetch(api,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({id})});
      if(restricted(response.status))return;
      if(!response.ok)throw Error();
      const saved=await response.json();
      if(saved.id!==id||!saved.readAt)throw Error();
      reload();
    }catch{setProblem('Chưa xác nhận được trạng thái đã đọc. Hãy tải lại trước khi thử lại.');}
    finally{pending.current=false;setSaving('');}
  }
  return <div className={wrap+' max-w-3xl'}>
    <div className="flex items-center gap-3">
      <h1 className="text-2xl font-semibold">Thông báo</h1>
      {data&&<span role="status" className="text-sm text-primary">{data.unread} chưa đọc</span>}
      <button className="btn-outline btn-md ml-auto" disabled={!!saving} onClick={()=>showPage()} aria-label="Tải lại"><RefreshCw size={16}/></button>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {[false,true].map(filter=><button key={String(filter)} aria-pressed={filter===unread}
        className={filter===unread?'btn-primary btn-md':'btn-outline btn-md'} disabled={!!saving}
        onClick={()=>showPage('',filter)}>{filter?'Chưa đọc':'Tất cả'}</button>)}
      {before&&<button className="ml-auto text-primary text-sm" disabled={!!saving} onClick={()=>showPage()}>Về tin mới nhất</button>}
    </div>
    {error&&<p role="alert" className="card p-4 text-danger">{error}</p>}
    {problem&&<p role="alert" className="text-danger text-sm">{problem}</p>}
    {!data&&!error&&<p role="status">Đang tải thông báo…</p>}
    {data&&<section className="card divide-y divide-border-subtle overflow-hidden">
      {!data.items.length&&<div className="text-center p-8 space-y-3"><Bell className="mx-auto text-primary"/>
        <p>{before?'Không còn thông báo ở trang này.':unread?'Bạn đã đọc hết thông báo.':'Chưa có thông báo.'}</p></div>}
      {data.items.map(n=>{
        const Icon=n.kind==='message'?MessageCircle:n.kind.startsWith('merchant-')?Store:Package;
        return <article key={n.id} className={'p-4 flex items-start gap-3 '+(!n.readAt?'bg-surface-muted':'')}>
          <Icon size={20} className={'shrink-0 mt-1 '+(n.readAt?'text-ink-muted':'text-primary')}/>
          <div className="flex-1 min-w-0 flex flex-wrap items-center gap-2 justify-between">
            <a href={n.href} className="space-y-1 hover:text-primary">
              <h2 className={n.readAt?'text-sm':'text-sm font-semibold'}>{titles[n.kind]??'Cập nhật mới'}</h2>
              <time className="text-xs text-ink-muted" dateTime={n.createdAt}>{timestamp(n.createdAt)}</time>
            </a>
            {n.readAt?<span className="text-xs text-ink-muted flex gap-1 items-center"><Check size={14}/>Đã đọc</span>:
              <button disabled={!!saving} className="text-primary text-sm py-2 disabled:opacity-50" onClick={()=>mark(n.id)}>
                {saving===n.id?'Đang lưu…':'Đánh dấu đã đọc'}</button>}
          </div>
        </article>;
      })}
    </section>}
    {data?.older&&<div className="text-center"><button className="btn-outline btn-md" disabled={!!saving}
      onClick={()=>showPage(data.items[data.items.length-1].id)}>Xem thông báo cũ hơn</button></div>}
  </div>;
}
