'use client';
import { usePreviewAction } from '../../lib/use-preview-action';

type Row={id:string;amount:number;createdAt:Date;shopId?:string;status:string;type:string;source:string;rejectReason?:string};
type Report={id:string;description:string;targetId:string;category:string};
type Snapshot={balance:number;held:number;pending:number;rows:Row[];canWithdraw:boolean;mismatches:number;reports:Report[];media:{bytes:number;maxBytes:number;warning:boolean}};
const format=(amount:number)=>amount.toLocaleString('vi-VN');
const field='w-full rounded-lg border border-slate-300 px-3 py-2';
const notice='Không phát sinh giao dịch thật.';
const labels:Record<string,string>={TOPUP:'Nạp xu',ORDER_REWARD:'Thưởng đơn hàng',SYSTEM:'Điều chỉnh',
  ORDER_PAYMENT:'Thanh toán',ORDER_REFUND:'Hoàn xu',REFUND:'Hoàn xu',PENDING:'Chờ duyệt',REJECTED:'Từ chối',TRANSFERRED:'Đã chuyển'};

function RequestForm({buyer,balance}:{buyer:boolean;balance:number}) {
  const {submit,pending,error}=usePreviewAction();
  const label=buyer?'Nạp xu':'Yêu cầu rút tiền';
  return <form className="card p-5 space-y-3" onSubmit={e=>{
    e.preventDefault();
    const amount=Number(new FormData(e.currentTarget).get('amount'));
    if(confirm(label+' · '+format(amount)+(buyer?' xu':' ₫')+'\n'+notice))
      void submit('finance',{action:buyer?'topup':'payout',amount},true);
  }}>
    <h2 className="font-semibold">{label}</h2>
    <label className="block text-sm">{buyer?'Số xu (10.000 đến 10.000.000)':'Số tiền (₫)'}
      <input className={field+' mt-2'} type="number" name="amount" required step="1" disabled={pending||(!buyer&&!balance)}
        min={buyer?10000:1} max={buyer?10000000:balance} />
    </label>
    <p className="text-sm text-ink-muted">{!buyer&&'Ngân hàng mẫu · SAMPLE. '}{notice}</p>
    <button className="btn-primary btn-md" disabled={pending||(!buyer&&!balance)}>Xác nhận</button>
    {error&&<p role="alert" className="text-danger">{error}</p>}
  </form>;
}

function Decision({row,report}:{row?:Row;report?:Report}) {
  const {submit,error,pending}=usePreviewAction();
  return <form className="card p-5 space-y-3 break-words" onSubmit={e=>{
    e.preventDefault();
    const reason=String(new FormData(e.currentTarget).get('reason')).trim();
    const status=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
    if(!status)return;
    if(report)void submit('feedback',{action:'close',id:report.id,reason,status});
    if(row&&confirm((status==='TRANSFERRED'?'Duyệt chuyển ':'Từ chối ')+format(row.amount)+' ₫?\n'+notice))
      void submit('finance',{action:'decide',id:row.id,status,...(reason?{reason}:{})});
  }}>
    {report&&<><h3 className="font-medium">Đơn {report.targetId} · {report.category}</h3><p>{report.description}</p></>}
    {row&&<><h3 className="font-medium">{format(row.amount)} ₫ · Shop {row.shopId}</h3>
      <p className="text-sm text-ink-muted">Ngân hàng mẫu · SAMPLE. {notice}</p></>}
    <input className={field} name="reason" required maxLength={500} aria-label="Lý do xử lý" placeholder={report?'Lý do xử lý':'Lý do nếu từ chối'}/>
    <div className="flex gap-3">
      <button className="btn-primary btn-md" formNoValidate={!!row} disabled={pending} value={row?'TRANSFERRED':'RESOLVED'}>
        {row?'Duyệt chuyển':'Đã giải quyết'}</button>
      <button className="btn-outline btn-md" value="REJECTED" disabled={pending}>Từ chối</button>
    </div>
    {error&&<p role="alert" className="text-danger">{error}</p>}
  </form>;
}
export function FinancePanel({portal,data}:{portal:string;data:Snapshot}) {
  if(portal==='admin')return <div className="mx-auto max-w-3xl space-y-4">
    <h1 className="text-2xl font-bold">Đối soát và báo cáo</h1>
    <p role="status">Khoản cần kiểm tra đối soát · {data.mismatches}</p>
    <p role={data.media.warning?'alert':'status'} className={data.media.warning?'text-danger':''}>
      Kho tệp đánh giá · {(100*data.media.bytes/data.media.maxBytes).toFixed(1)}% dung lượng.
      {data.media.warning&&' Sắp đầy. Hệ thống sẽ chặn tệp mới nếu vượt 90%.'}
    </p>
    <h2 className="font-semibold">Yêu cầu rút tiền chờ duyệt ({data.rows.length})</h2>
    {data.rows.map(row=><Decision key={row.id} row={row}/>)}
    <h2 className="font-semibold">Báo cáo đơn hàng chờ xử lý ({data.reports.length})</h2>
    {data.reports.map(report=><Decision key={report.id} report={report}/>)}
  </div>;
  const buyer=portal==='customer';
  const unit=buyer?' xu':' ₫';
  return <div className="mx-auto max-w-3xl space-y-4">
    <h1 className="text-2xl font-bold">{buyer?'Ví xu':'Số dư cửa hàng'}</h1>
    <div className="card p-5 space-y-2">
      <p>Số dư khả dụng</p><strong className="block text-3xl">{format(data.balance)+unit}</strong>
      {!buyer&&<p>Chờ đối soát sau 72 giờ · {format(data.pending)} ₫</p>}
      <p>{buyer?'Đang giữ':'Chờ rút'} · {format(data.held)+unit}</p>
    </div>
    {buyer||data.canWithdraw?<RequestForm buyer={buyer} balance={data.balance}/>:<p>Tài khoản chỉ có quyền xem số dư.</p>}
    {(buyer||data.canWithdraw)&&<section className="card p-5"><h2 className="font-semibold mb-3">{buyer?'Giao dịch gần đây':'Lịch sử rút tiền'}</h2>
      {!data.rows.length&&<p>Chưa có giao dịch.</p>}
      {data.rows.map((r,i)=><div key={r.id??i} className="flex justify-between gap-3 border-t border-slate-100 py-3">
        <div>{labels[buyer?r.source:r.status]??'Giao dịch'}<p className="text-xs text-ink-muted">
          {new Date(r.createdAt).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})}</p>
          {r.rejectReason&&<p>{r.rejectReason}</p>}</div>
        <strong>{buyer?(r.type==='CREDIT'?'+':'−'):''}{format(r.amount)+unit}</strong>
      </div>)}
    </section>}
  </div>;
}
