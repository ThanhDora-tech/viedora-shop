'use client';
import {useRef,useState} from 'react';
import {loginPath} from '../../lib/return-path';
import {field} from '../cart/shop';

export type Profile={email:string|null;name:string;phone:string;gender:string;birthday:string;version:number;canChangePassword:boolean};
import {budgetMessages} from '../../lib/budget-messages';
const messages:Record<string,string>={
  ...budgetMessages,
  registration:'Chưa tạo được tài khoản. Kiểm tra email, mật khẩu hoặc đăng nhập nếu bạn đã đăng ký.',
  credentials:'Thông tin đăng nhập chưa đúng. Hãy kiểm tra lại.',
  'slow-down':'Đã đạt giới hạn yêu cầu. Hãy thử lại sau.',
  'account-input':'Kiểm tra lại thông tin bạn vừa nhập.',
  'stale-profile':'Hồ sơ vừa thay đổi ở nơi khác. Hãy tải lại trang trước khi sửa.',
  'personal-only':'Thao tác chỉ dành cho tài khoản cá nhân.',
  'same-password':'Mật khẩu mới phải khác mật khẩu hiện tại.',
  'mail-failed':'Chưa gửi được thư. Hãy chọn gửi lại thư xác minh bằng email và mật khẩu đã đăng ký.',
  mismatch:'Hai mật khẩu chưa khớp.',
};
const endpoint='/api/firebase-preview/account';
function useAccount(){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const lock=useRef(false);
  async function submit(form:HTMLFormElement,action:string,success:(data:any)=>void,extra:object={}){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    const fields=Object.fromEntries(new FormData(form));
    try{
      const {confirm,...data}=fields;
      if(confirm!==undefined&&confirm!==(data.next??data.password)){setError(messages.mismatch);return;}
      const response=await fetch(endpoint,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action,...data,...extra})});
      const result=await response.json();
      if(result.error==='session'){location.replace(loginPath(location.pathname));return;}
      if(result.error==='password-uncertain'){location.replace(loginPath(undefined,result.error));return;}
      if(!response.ok){setError(messages[result.error]??'Dịch vụ tạm gián đoạn. Vui lòng thử lại.');return;}
      success(result);
    }catch{setError('Chưa nhận được kết quả. Hãy kiểm tra kết nối và trạng thái tài khoản.');}
    finally{
      form.querySelectorAll<HTMLInputElement>('input[type=password]').forEach(el=>el.value='');
      setBusy(false);lock.current=false;
    }
  }
  return {busy,error,submit};
}
function Secret({label,name,current=false}:{label:string;name:string;current?:boolean}){
  return <label>{label}<input type="password" name={name} className={field} required minLength={8} maxLength={128}
    autoComplete={current?'current-password':'new-password'}/></label>;
}
const formClass='card grid gap-4 p-5 text-sm min-w-0';
function Submit({error,busy,label}:{error:string;busy:boolean;label:string}){
  return <>{error&&<p className="text-danger" role="alert">{error}</p>}
    <button className="btn-primary btn-md disabled:opacity-50" disabled={busy}>{busy?'Đang xử lý…':label}</button></>;
}
export function Registration({mode,target}:{mode:'register'|'resend';target?:string}){
  const {busy,error,submit}=useAccount();
  const [status,setStatus]=useState('');
  const create=mode==='register';
  const title=create?'Tạo tài khoản':'Gửi lại thư xác minh';
  const login=loginPath(target);
  const resend='/firebase-preview?mode=resend'+(target?'&returnTo='+encodeURIComponent(target):'');
  return <div className="container-page mx-auto max-w-lg space-y-5 py-10">
    <h1 className="text-2xl font-semibold">{status?'Xác minh email':title}</h1>
    {status?<div role="status" className="card p-5 space-y-3">
      <p>{status==='verified'?'Email đã được xác minh. Bạn có thể đăng nhập.':'Hãy mở liên kết trong thư xác minh rồi quay lại đây để đăng nhập. Kiểm tra cả thư mục Spam.'}</p>
      {status==='sent'&&<a className="inline-block text-primary" href={resend}>Gửi lại thư xác minh</a>}
    </div>:<form method="post" action={endpoint} className={formClass} onSubmit={e=>{
      e.preventDefault();void submit(e.currentTarget,mode,r=>setStatus(r.status));}}>
      <label>Email<input name="email" className={field} type="email" autoComplete="email" maxLength={254} required/></label>
      <Secret name="password" label={create?'Mật khẩu (8–128 ký tự)':'Mật khẩu đã đăng ký'} current={!create}/>
      {create&&<Secret name="confirm" label="Nhập lại mật khẩu"/>}
      <p className="text-ink-muted">Firebase sẽ gửi liên kết xác minh đến địa chỉ email của bạn.</p>
      <Submit error={error} busy={busy} label={title}/>
      {create&&<a className="text-primary" href={resend}>Đã đăng ký nhưng chưa nhận thư?</a>}
    </form>}
    <a className="btn-outline btn-md" href={login}>Đăng nhập</a>
  </div>;
}
export function EditProfile({profile}:{profile:Profile}){
  const {busy,error,submit}=useAccount();
  const [version,setVersion]=useState(profile.version);
  const [saved,mark]=useState(false);
  return <form method="post" action={endpoint} className={formClass} onChange={()=>mark(false)} onSubmit={e=>{
    e.preventDefault();mark(false);void submit(e.currentTarget,'profile',r=>{setVersion(r.version);mark(true);},{version});
  }}>
    <h1 className="text-xl font-semibold">Hồ sơ của tôi</h1>
    {profile.email?<p className="break-all">{profile.email} · Đã xác minh</p>:<p>Đăng nhập lại bằng Firebase để cập nhật email đã xác minh.</p>}
    <fieldset disabled={busy} className="grid gap-4 min-w-0 sm:grid-cols-2">
      <label>Họ và tên<input name="name" className={field} autoComplete="name" required maxLength={100} defaultValue={profile.name}/></label>
      <label>Số điện thoại<input name="phone" type="tel" className={field} autoComplete="tel" pattern="(0|[+]84)[0-9]{9}" defaultValue={profile.phone}/></label>
      <label>Giới tính<select name="gender" defaultValue={profile.gender} className={field}>
        <option value="">Không cung cấp</option><option value="MALE">Nam</option><option value="FEMALE">Nữ</option><option value="OTHER">Khác</option>
      </select></label>
      <label>Ngày sinh<input className={field} type="date" name="birthday" autoComplete="bday" min="1900-01-01" defaultValue={profile.birthday}/></label>
    </fieldset>
    {saved&&<p role="status">Đã lưu hồ sơ.</p>}
    <Submit error={error} busy={busy} label="Lưu thay đổi"/>
    <div className="flex gap-4 text-primary flex-wrap"><a href="/profile/addresses">Quản lý địa chỉ</a>
      {profile.canChangePassword&&<a href="/profile/password">Đổi mật khẩu</a>}</div>
  </form>;
}
export function ChangePassword(){
  const {busy,error,submit}=useAccount();
  return <form method="post" action={endpoint} className={formClass} onSubmit={e=>{
    e.preventDefault();void submit(e.currentTarget,'password',()=>location.replace(loginPath(undefined,'changed')));
  }}>
    <h1 className="text-xl font-semibold">Đổi mật khẩu</h1>
    <Secret name="current" label="Mật khẩu hiện tại" current/>
    <Secret name="next" label="Mật khẩu mới (8–128 ký tự)"/>
    <Secret name="confirm" label="Nhập lại mật khẩu mới"/>
    <p>Thao tác này sẽ đăng xuất tài khoản trên mọi thiết bị và cả ba cổng.</p>
    <Submit error={error} busy={busy} label="Đổi mật khẩu"/>
    <a href="/profile" className="text-primary">Quay lại hồ sơ</a>
  </form>;
}
