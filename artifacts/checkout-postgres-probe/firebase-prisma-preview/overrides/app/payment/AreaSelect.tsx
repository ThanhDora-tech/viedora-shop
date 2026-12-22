'use client';
import {useEffect,useState} from 'react';
import {field} from '../cart/shop';
export type Region={provinceId:number;districtId:number;wardId:number};
export type Place={id:number;name:string};
function Options({values}:{values:Place[]}){
  return <>{values.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</>;
}
export function AreaSelect({provinces,value,onChange}:{provinces:Place[];value:Region;onChange:(v:Region)=>void}){
  const [districts,setDistricts]=useState<Place[]>([]);
  const [wards,setWards]=useState<Place[]>([]);
  const [retry,setRetry]=useState(0);
  const [failed,setFailed]=useState(false);
  const {provinceId,districtId,wardId}=value;
  useEffect(()=>{
    if(!provinceId)return;
    const ctrl=new AbortController();
    setFailed(false);
    async function load(query:string){
      const res=await fetch('/api/firebase-preview/locations?province='+provinceId+query,{signal:ctrl.signal});
      if(!res.ok)throw Error();
      const list:Place[]=await res.json();
      if(!list.length)throw Error();
      return list;
    }
    Promise.all([load(''),districtId?load('&district='+districtId):[]]).then(([districts,wards])=>{
      if(!ctrl.signal.aborted){setDistricts(districts);setWards(wards);}
    }).catch(()=>{if(!ctrl.signal.aborted)setFailed(true);});
    return ()=>ctrl.abort();
  },[provinceId,districtId,retry]);
  return <div className="grid gap-3 text-sm sm:grid-cols-3">
    <label className="min-w-0">Tỉnh / Thành phố
      <select className={field} required name="province" value={provinceId||''} onChange={e=>{
        setDistricts([]);setWards([]);setFailed(false);
        onChange({provinceId:Number(e.target.value),districtId:0,wardId:0});
      }}><option value="">Chọn tỉnh, thành</option><Options values={provinces}/></select>
    </label>
    <label className="min-w-0">Quận / Huyện
      <select className={field} required name="district" value={districtId||''} disabled={!districts.length} onChange={e=>{
        setWards([]);onChange({provinceId,districtId:Number(e.target.value),wardId:0});
      }}><option value="">Chọn quận, huyện</option><Options values={districts}/></select>
    </label>
    <label className="min-w-0">Phường / Xã
      <select className={field} required name="ward" value={wardId||''} disabled={!wards.length}
        onChange={e=>onChange({...value,wardId:Number(e.target.value)})}>
        <option value="">Chọn phường, xã</option><Options values={wards}/></select>
    </label>
    {failed&&<p role="alert" className="text-danger sm:col-span-3">Không tải được khu vực. <button type="button" className="underline" onClick={()=>setRetry(n=>n+1)}>Thử lại</button></p>}
  </div>;
}
