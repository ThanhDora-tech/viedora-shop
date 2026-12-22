'use client';
import {useEffect,useState} from 'react';
import {Mail,Tag,Clock3,RefreshCw} from 'lucide-react';
import {wrap,field} from '../cart/shop';

type Choice={enabled:boolean;revision:string|null};
type Campaign={id:string;subject:string;introContent:string;status:string;scheduledAt:string|null;promotion:{code:string};
  recipientCount:number;sentCount:number;deliveredCount:number;openedCount:number;clickedCount:number};
type Info={hours:number}&({owner:false;offers:Choice;reminders:Choice}|{owner:true;fixture:boolean;campaigns:Campaign[];
  promotions:{id:string;code:string;name:string}[]});
const api='/api/firebase-preview/marketing';
const names={offers:'Ưu đãi và mã giảm giá',reminders:'Nhắc voucher sắp hết hạn'};
const status:Record<string,string>={DRAFT:'Bản nháp',SCHEDULED:'Đã đặt giờ',PROCESSING:'Đã xếp hàng',COMPLETED:'Hoàn tất',CANCELLED:'Đã hủy',FAILED:'Lỗi'};
import {budgetMessages} from '../../lib/budget-messages';
const errors:Record<string,string>={
  ...budgetMessages,
  permission:'Tài khoản này không có quyền quản lý email.',
  'mail-personal':'Cần tài khoản cá nhân có email đã xác minh.',
  'mail-conflict':'Dữ liệu đã thay đổi hoặc chưa đến giờ chạy. Hãy tải lại và kiểm tra voucher.',
  'mail-input':'Kiểm tra nội dung, voucher và thời gian.',
  'mail-disabled':'Chưa bật gửi thư trên Preview.'};
export default function Marketing(){
  const [info,setInfo]=useState<Info>();
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const [note,setNote]=useState('');
  async function load(body?:object,message?:string){
    setBusy(true);setError('');setNote('');
    try{
      const request=async(input?:object)=>{
        const res=await fetch(api,{cache:'no-store',...(input?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)}:{})});
        if(res.status===401){location.replace('/firebase-preview');return;}
        const data=await res.json();
        if(!res.ok){if(res.status===403)setInfo(undefined);throw new Error(errors[data.error]||'Không thể cập nhật. Vui lòng tải lại.');}
        return data;
      };
      const result=body?await request(body):null;
      setInfo(await request());
      if(result)setNote(message??(result.queued!==undefined?'Đã xếp hàng '+result.queued+' thư kiểm thử.':'Đủ điều kiện: '+result.eligible+'. Đã loại: '+result.excluded+'.'));
      return true;
    }catch(e){setError(e instanceof Error?e.message:'Vui lòng thử lại.');return false;}
    finally{setBusy(false);}
  }
  useEffect(()=>{void load();},[]);
  return <div className={wrap+' max-w-3xl'}>
    <header className="flex items-center gap-3"><Mail className="text-primary shrink-0"/>
      <h1 className="text-2xl font-semibold">{info?.owner?'Chiến dịch email':'Email ưu đãi'}</h1>
      <button className="btn-outline btn-md ml-auto" aria-label="Tải lại" disabled={busy} onClick={()=>void load()}><RefreshCw size={16}/></button>
    </header>
    {error&&<p role="alert" className="card p-4 text-danger">{error}</p>}
    {note&&<p role="status" className="card p-4">{note}</p>}
    {busy&&!info&&<p>Đang tải…</p>}
    {info&&(info.owner?<><p className="card p-4">Gửi email thật đang tắt. Giờ đã chọn là thời điểm sớm nhất có thể chạy thủ công.</p>
      <form className="card p-5 space-y-4" onSubmit={async e=>{
        e.preventDefault();const form=e.currentTarget,f=new FormData(form),time=String(f.get('time'));
        if(await load({action:'draft',id:crypto.randomUUID(),promotionId:f.get('promotion'),subject:f.get('subject'),
          intro:f.get('intro'),schedule:time?new Date(time).toISOString():null},'Đã lưu chiến dịch.'))form.reset();
      }}>
        <h2 className="font-semibold text-lg">Tạo chiến dịch</h2>
        <label className="block">Voucher<select name="promotion" className={field} required defaultValue="">
          <option value="" disabled>Chọn voucher đang hoạt động</option>
          {info.promotions.map(p=><option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></label>
        <label className="block">Tiêu đề<input className={field} name="subject" required minLength={3} maxLength={200}/></label>
        <label className="block">Lời giới thiệu<textarea className={field} name="intro" required minLength={3} maxLength={1500}/></label>
        <label className="block">Giờ bắt đầu theo giờ máy của bạn (tùy chọn)<input className={field} type="datetime-local" name="time"/></label>
        <button className="btn-primary btn-md" disabled={busy||!info.promotions.length}>Lưu chiến dịch</button>
      </form>
      {info.fixture&&<div className="flex gap-2 flex-wrap">
        <button disabled={busy} className="btn-outline btn-md" onClick={()=>void load({action:'reminders'})}>Quét voucher sắp hết hạn</button>
        <button disabled={busy} className="btn-outline btn-md" onClick={()=>void load({action:'review'})}>Kiểm tra hàng đợi</button></div>}
      {info.campaigns.map(c=><article className="card p-5 space-y-3 break-words" key={c.id}>
        <p className="text-sm text-primary">{c.promotion.code} · {status[c.status]} {c.scheduledAt&&new Date(c.scheduledAt).toLocaleString('vi-VN')}</p>
        <h2 className="font-semibold">{c.subject}</h2><p>{c.introContent}</p>
        <p className="text-sm">Người nhận {c.recipientCount} · Đã gửi {c.sentCount} · Đã nhận {c.deliveredCount} · Đã mở {c.openedCount} · Đã nhấp {c.clickedCount}</p>
        <div className="flex gap-2 flex-wrap">
          {['DRAFT','SCHEDULED'].includes(c.status)&&<button className="btn-primary btn-md" disabled={busy||!info.fixture}
            onClick={()=>void load({action:'launch',id:c.id})}>Xếp hàng kiểm thử</button>}
          {['DRAFT','SCHEDULED','PROCESSING'].includes(c.status)&&<button disabled={busy} className="btn-outline btn-md"
            onClick={()=>void load({action:'cancel',id:c.id},'Đã hủy chiến dịch.')}>Hủy chiến dịch</button>}
        </div></article>)}
    </>:<>
      <p>Chọn nội dung bạn muốn nhận qua email. Bạn có thể hủy từng loại bất cứ lúc nào.</p>
      <div className="card divide-y divide-border-subtle">{(['offers','reminders'] as const).map(topic=>{
        const c=info[topic],Icon=topic==='offers'?Tag:Clock3;
        return <section key={topic} className="flex flex-wrap sm:flex-nowrap gap-4 items-center p-5">
          <Icon className="text-primary shrink-0" size={22}/>
          <div className="flex-1 min-w-40"><h2 className="font-semibold">{names[topic]}</h2>
            <p className="mt-1 text-sm">{topic==='offers'?'Thông tin các chương trình khuyến mãi mới.':'Nhắc bạn trong '+info.hours+' giờ cuối nếu voucher đã lưu vẫn chưa dùng.'}</p>
          </div>
          <button disabled={busy} role="switch" aria-label={names[topic]} aria-checked={c.enabled} data-topic={topic}
            className={(c.enabled?'btn-outline':'btn-primary')+' btn-md ml-auto shrink-0'}
            onClick={()=>void load({action:'choice',topic,revision:c.revision,enabled:!c.enabled},
              (c.enabled?'Đã hủy đăng ký. ':'Đã đăng ký. ')+names[topic])}>{c.enabled?'Hủy đăng ký':'Đăng ký'}</button>
        </section>;
      })}</div>
      <p className="text-sm">Lựa chọn này không ảnh hưởng đến thư xác minh tài khoản.</p>
    </>)}
  </div>;
}
