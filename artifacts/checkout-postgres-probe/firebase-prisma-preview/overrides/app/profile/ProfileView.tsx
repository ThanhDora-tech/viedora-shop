import {cookies} from 'next/headers';
import {redirect} from 'next/navigation';
import {portal,sessionCookie} from '../../lib/firebase-preview';
import {loginPath} from '../../lib/return-path';
import {customerProfile,ApiError} from '../../lib/prisma-preview/backend.mjs';
import {ChangePassword,EditProfile} from '../firebase-preview/AccountForms';

export async function ProfileView({password=false}:{password?:boolean}){
  try{
    const profile=await customerProfile((await cookies()).get(sessionCookie)?.value,portal);
    if(!password)return <EditProfile profile={profile}/>;
    if(profile.canChangePassword)return <ChangePassword/>;
    return <p className="card p-5" role="alert">Đổi mật khẩu chỉ dành cho tài khoản Firebase cá nhân đã xác minh. <a className="text-primary" href="/profile">Về hồ sơ</a></p>;
  }catch(e){
    if(e instanceof ApiError&&e.status===401)redirect(loginPath(password?'/profile/password':'/profile'));
    return <p className="card p-5" role="alert">{e instanceof ApiError&&e.status===403?'Hãy dùng tài khoản cá nhân để quản lý hồ sơ.':'Chưa tải được hồ sơ. Vui lòng thử lại.'}</p>;
  }
}
