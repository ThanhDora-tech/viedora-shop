'use client';
import {useRef,useState} from 'react';
import {AreaSelect,type Place} from '../payment/AreaSelect';
import {field,wrap} from '../cart/shop';
import {loginPath} from '../../lib/return-path';

const status={PENDING:'Chờ duyệt',REJECTED:'Bị từ chối',APPROVED:'Đang hoạt động',SUSPENDED:'Tạm khóa'};
const actions={submit:'Nộp hồ sơ',approve:'Duyệt và cấp quyền bán',reject:'Từ chối',suspend:'Tạm khóa',resume:'Mở lại'};
type Application={id:string;legalName:string;taxCode:string|null;type:string;approvalStatus:keyof typeof status;version:number;
  shop:{name:string;pickupProvinceId:number;pickupDistrictId:number;pickupWardId:number;pickupAddress:string}|null;
  history:{action:keyof typeof actions;reason:string;at:string}[]};
import {budgetMessages} from '../../lib/budget-messages';
const failures:Record<string,string>={
  ...budgetMessages,
  'merchant-input':'Kiểm tra lại thông tin và lý do xử lý.',
  'merchant-state':'Trạng thái hồ sơ đã thay đổi. Hãy tải lại trang trước khi tiếp tục.',
  'merchant-personal':'Tài khoản đã có quyền nhân viên hoặc người bán không thể nộp hồ sơ mới.',
  permission:'Bạn không có quyền thực hiện thao tác này.',area:'Vui lòng kiểm tra lại khu vực lấy hàng.',
};
function Card({row,portal,provinces}:{row?:Application;portal:string;provinces:Place[]}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [reason,setReason]=useState('');
  const [type,setType]=useState(row?.type??'INDIVIDUAL');
  const [region,setRegion]=useState({provinceId:row?.shop?.pickupProvinceId??0,
    districtId:row?.shop?.pickupDistrictId??0,wardId:row?.shop?.pickupWardId??0});
  const lock=useRef(false);
  const editable=portal==='customer'&&(!row||row.approvalStatus==='REJECTED');
  async function change(action:keyof typeof actions,form?:HTMLFormElement){
    if(lock.current)return;
    if(!form&&!window.confirm(actions[action]+' cho '+row?.shop?.name+'?'))return;
    lock.current=true;setBusy(true);setError('');
    try{
      const data=form?new FormData(form):null;
      const body={action,version:row?.version??0,...(data?{type,legalName:data.get('legalName'),taxCode:data.get('taxCode'),
        shopName:data.get('shopName'),region}:{id:row?.id,reason:reason.trim()})};
      const response=await fetch('/api/firebase-preview/merchant',{method:'POST',cache:'no-store',
        headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      if(response.status===401){location.assign(loginPath(location.pathname));return;}
      if(!response.ok){
        const result=await response.json();
        setError(failures[result.error]??'Chưa cập nhật được hồ sơ. Vui lòng kiểm tra lại.');
        return;
      }
      location.reload();
    }catch{setError('Kết nối gián đoạn. Tải lại trang để kiểm tra kết quả.');}
    finally{lock.current=false;setBusy(false);}
  }
  return <article className="card p-5 space-y-4 min-w-0 text-sm break-words">
    {row&&<>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{row.shop?.name||row.legalName}</h2>
        <strong className="rounded-md bg-surface-muted px-3 py-2 text-primary">{status[row.approvalStatus]}</strong>
      </div>
      <p>{row.type==='BUSINESS'?'Doanh nghiệp':'Cá nhân'} · {row.legalName}</p>
      {row.taxCode&&<p>Mã số thuế · {row.taxCode}</p>}
      {row.shop?.pickupAddress&&<p>Khu vực lấy hàng · {row.shop.pickupAddress}</p>}
      {row.approvalStatus==='SUSPENDED'&&<p>Hoạt động bán hàng đang tạm dừng. Tài khoản mua hàng vẫn sử dụng được.</p>}
      {row.approvalStatus==='APPROVED'&&portal==='customer'&&<p>Bạn có thể đăng nhập cổng Seller bằng cùng tài khoản.</p>}
      <ol className="border-t pt-3 space-y-2 text-ink-muted">{row.history.map((h,i)=>
        <li key={i}>{new Date(h.at).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})} · {actions[h.action]}{h.reason&&' · '+h.reason}</li>)}</ol>
    </>}
    {editable&&<form method="post" action="/api/firebase-preview/merchant" onSubmit={e=>{e.preventDefault();void change('submit',e.currentTarget);}}>
      <fieldset className="grid gap-4 min-w-0" disabled={busy}>
        <label>Loại hình<select name="type" value={type} onChange={e=>setType(e.target.value)} className={field}>
          <option value="INDIVIDUAL">Cá nhân</option><option value="BUSINESS">Doanh nghiệp</option></select></label>
        <label>Tên pháp lý<input className={field} name="legalName" required maxLength={150} defaultValue={row?.legalName}/></label>
        <label>Mã số thuế{type==='INDIVIDUAL'?' (không bắt buộc)':''}<input className={field} name="taxCode"
          required={type==='BUSINESS'} maxLength={100} defaultValue={row?.taxCode??''}/></label>
        <label>Tên cửa hàng<input className={field} name="shopName" required maxLength={150} defaultValue={row?.shop?.name}/></label>
        <p className="font-semibold">Khu vực lấy hàng</p>
        <AreaSelect value={region} onChange={setRegion} provinces={provinces}/>
        <button disabled={!region.wardId||busy} className="btn-primary btn-md disabled:opacity-50">{row?'Nộp lại hồ sơ':'Nộp hồ sơ'}</button>
      </fieldset>
    </form>}
    {portal==='admin'&&row&&row.approvalStatus!=='REJECTED'&&<fieldset disabled={busy} className="space-y-3 min-w-0">
      <label>Lý do gửi cho người nộp (bắt buộc khi từ chối hoặc tạm khóa)
        <textarea className={field} name="reason" maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <div className="flex flex-wrap gap-3">
        {row.approvalStatus==='PENDING'&&<>
          <button className="btn-primary btn-md" onClick={()=>change('approve')}>{actions.approve}</button>
          <button className="btn-outline btn-md disabled:opacity-50" disabled={!reason.trim()} onClick={()=>change('reject')}>{actions.reject}</button>
        </>}
        {row.approvalStatus==='APPROVED'&&<button className="btn-outline btn-md disabled:opacity-50" disabled={!reason.trim()} onClick={()=>change('suspend')}>{actions.suspend}</button>}
        {row.approvalStatus==='SUSPENDED'&&<button className="btn-primary btn-md" onClick={()=>change('resume')}>{actions.resume}</button>}
      </div>
    </fieldset>}
    {error&&<p role="alert" className="text-danger">{error}</p>}
  </article>;
}
export function MerchantPanel({rows,portal,provinces}:{rows:Application[];portal:string;provinces:Place[]}){
  const [filter,setFilter]=useState('');
  const admin=portal==='admin';
  const visible=rows.filter(row=>!filter||row.approvalStatus===filter);
  return <div className={portal==='customer'?'space-y-4 min-w-0':wrap+' max-w-3xl'}>
    <h1 className="font-semibold text-2xl">{admin?'Duyệt người bán':portal==='seller'?'Trạng thái shop':'Đăng ký bán hàng'}</h1>
    {admin&&<label className="block text-sm">Trạng thái hồ sơ<select value={filter} className={field} onChange={e=>setFilter(e.target.value)}>
      <option value="">Tất cả</option>{Object.entries(status).map(([key,value])=><option key={key} value={key}>{value}</option>)}</select></label>}
    {visible.map(row=><Card key={row.id} row={row} portal={portal} provinces={provinces}/>)}
    {!rows.length&&portal==='customer'&&<Card portal={portal} provinces={provinces}/>}
    {!visible.length&&admin&&<p>Chưa có hồ sơ phù hợp.</p>}
  </div>;
}
