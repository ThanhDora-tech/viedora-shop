'use client';
import {useEffect,useState} from 'react';
import {Gauge,RefreshCw} from 'lucide-react';
import {wrap} from '../cart/shop';

const states={clear:'Trong hạn mức',warning:'Cảnh báo',limited:'Hạn chế tạo mới',blocked:'Đã chạm trần',stale:'Số liệu cũ'};
type Row={metric:string;used:number;capacity:number;state:keyof typeof states;at?:string};
type Channel={enabled:boolean;pending:number;failed:number;last:number|null};
type Monitor={updated:string;report:{email:Channel;github:Channel;active:{key:string;level:keyof typeof states|'failed';created:number}[]}};
type Report={monitor:Monitor|null;rows:Row[];hosting:boolean;scans:number;events:{target:string;before:keyof typeof states;createdAt:string}[]};
const labels:Record<string,[string,string]>={
  fluid_cpu_duration:['CPU hoạt động','giờ'],fluid_duration:['Bộ nhớ cấp phát','GB-giờ'],function_invocations:['Lần gọi hàm','lượt'],
  edge_requests:['Yêu cầu CDN','lượt'],fast_origin_transfer:['Truyền từ máy chủ gốc','GB'],fast_data_transfer:['Dữ liệu truyền đi','GB'],
  db:['Dung lượng cơ sở dữ liệu','GB'],sql:['SQL ghi nhận từ Preview','câu / tháng'],
  ai:['AI trên máy chủ','lượt / ngày'],media:['Ảnh và video','MiB'],video:['Xử lý video','lượt / ngày'],
  documents:['Tài liệu chatbot','tài liệu'],verify:['Yêu cầu gửi thư xác minh','lượt / ngày'],auth:['Yêu cầu xác thực','lượt / ngày']
};
const format=(n:number)=>n.toLocaleString('vi-VN',{maximumFractionDigits:3});
const date=(at:string)=>new Date(at).toLocaleString('vi-VN',{timeZone:'Asia/Bangkok',dateStyle:'short',timeStyle:'short'});
function Metric({row:r}:{row:Row}){
  const [name,unit]=labels[r.metric]??[r.metric,''];
  const scale=r.metric==='db'?1e9:r.metric==='media'?1048576:1;
  const pct=r.used/r.capacity*100;
  const color=r.state==='clear'?'bg-emerald-600':r.state==='warning'||r.state==='stale'?'bg-amber-500':'bg-red-600';
  return <div className="p-4 space-y-2">
    <div className="flex flex-wrap justify-between gap-1"><h3 className="font-medium">{name}</h3>
      <span className="text-sm">{states[r.state]}</span></div>
    <div className="h-2 rounded-full bg-slate-100 overflow-hidden" role="meter" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(pct,100)}>
      <div className={'h-full '+color} style={{width:Math.min(pct,100)+'%'}}/></div>
    <div className="flex justify-between gap-2 text-sm tabular-nums"><span>{format(r.used/scale)} / {format(r.capacity/scale)} {unit}</span><strong>{format(pct)}%</strong></div>
  </div>;
}
export default function Budget(){
  const [data,setData]=useState<Report>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function load(){
    setBusy(true);setError('');
    try{
      const res=await fetch('/api/firebase-preview/budget',{cache:'no-store'});
      if(res.status===401||res.status===403){setData(undefined);setError('Chỉ chủ dự án đã đăng nhập mới xem được hạn mức.');return;}
      if(!res.ok)throw Error();
      setData(await res.json());
    }catch{setData(undefined);setError('Tạm thời không đọc được số liệu. Hãy kiểm tra dịch vụ trước khi tiếp tục.');}
    finally{setBusy(false);}
  }
  useEffect(()=>{void load();},[]);
  const measured=data?.rows.find(r=>r.at)?.at;
  return <div className={wrap+' max-w-4xl'}>
    <header className="flex items-center gap-3"><Gauge className="text-primary"/><h1 className="font-semibold text-2xl">Hạn mức dịch vụ</h1>
      <button className="btn-outline btn-md ml-auto" disabled={busy} aria-label="Tải lại" onClick={()=>void load()}><RefreshCw size={16}/></button></header>
    {error&&<p className="card p-4 text-danger" role="alert">{error}</p>}
    {busy&&!data&&<p>Đang đọc số liệu…</p>}
    {data&&<>
      <section className="card p-4 space-y-3">
        <h2 className="font-semibold text-lg">Cảnh báo vận hành</h2>
        {!data.monitor?<p role="alert">Chưa có báo cáo từ máy giám sát.</p>:<>
          <p className="text-sm">Lần kiểm tra gần nhất lúc {date(data.monitor.updated)} (UTC+7)</p>
          {Date.now()-Date.parse(data.monitor.updated)>15*60000&&<p role="alert" className="text-danger">Đã quá 15 phút chưa có báo cáo mới. Hãy kiểm tra lịch Windows.</p>}
          <div className="grid gap-3 sm:grid-cols-2">{(['email','github'] as const).map(k=>{
            const c=data.monitor!.report[k];
            return <article key={k} className="rounded-lg bg-surface-alt p-3 space-y-1 text-sm">
              <h3 className="font-semibold">{k==='email'?'Gmail':'GitHub Issues'}</h3>
              <p>{!c.enabled?(k==='email'?'Chưa kết nối gửi thư':'Chưa bật'):c.failed?'Gửi lỗi, đang thử lại':'Đã cấu hình'}</p>
              <p>Đang chờ {c.pending} · Gửi lỗi {c.failed}</p>
              {c.last&&<p>Lần gửi thành công gần nhất lúc {date(new Date(c.last).toISOString())}</p>}
            </article>;
          })}</div>
          {data.monitor.report.active.map(a=><p role="alert" className="text-sm break-words" key={a.key}>{a.key} · {a.level==='failed'?'Cần kiểm tra':states[a.level]} · {date(new Date(a.created).toISOString())}</p>)}
        </>}
      </section>
      <p>Cảnh báo từ 80%. Từ 90%, hệ thống hạn chế tạo mới ở các luồng liên quan để dành chỗ cho dữ liệu hiện có và xử lý đơn.</p>
      {data.rows.filter(r=>r.state!=='clear').map(r=><p key={r.metric} className="card p-3 font-medium" role="alert">{labels[r.metric]?.[0]} · {states[r.state]}</p>)}
      <section className="space-y-2"><h2 className="text-lg font-semibold">Vercel Hobby · 30 ngày gần nhất</h2>
        {measured&&data.hosting?<p className="text-sm">Cập nhật lúc {date(measured)} (UTC+7). Lịch Windows lấy số liệu mỗi giờ.</p>:<p role="alert">Chưa có số liệu Vercel.</p>}
        <div className="card grid sm:grid-cols-2">{data.rows.filter(r=>r.at).map(r=><Metric key={r.metric} row={r}/>)}</div>
      </section>
      <section className="space-y-2"><h2 className="text-lg font-semibold">Prisma Postgres</h2>
        <p className="text-sm">Chỉ đo cơ sở dữ liệu này. Bộ đếm SQL ước tính từ khi bật theo tháng UTC, có thể thiếu truy vấn ngoài Preview hoặc khi hàm bị ngắt.</p>
        <div className="card grid sm:grid-cols-2">{data.rows.filter(r=>['sql','db'].includes(r.metric)).map(r=><Metric key={r.metric} row={r}/>)}</div>
        <p className="text-sm">{data.scans} lượt quét trong 24 giờ. Lịch 5 phút dự kiến 8.640 lượt trong 30 ngày, khoảng 17.280 câu SQL nếu các lượt đều rỗng, chưa cộng đồng bộ số liệu.</p>
      </section>
      <section className="space-y-2"><h2 className="text-lg font-semibold">Ngân sách nội bộ Preview</h2>
        <p className="text-sm">Các bộ đếm ngày dùng UTC. Thư marketing đang tắt. Chưa xác nhận mức sử dụng của toàn dự án Firebase.</p>
        <div className="card grid sm:grid-cols-2">{data.rows.filter(r=>!r.at&&!['sql','db'].includes(r.metric)).map(r=><Metric key={r.metric} row={r}/>)}</div>
      </section>
      <section className="card p-4 space-y-2"><h2 className="font-semibold">Thay đổi gần đây</h2>
        {!data.events.length&&<p>Chưa có cảnh báo.</p>}
        {data.events.map((e,i)=><p key={i} className="text-sm">{date(e.createdAt)} · {labels[e.target]?.[0]} · {states[e.before]}</p>)}
      </section>
    </>}
  </div>;
}
