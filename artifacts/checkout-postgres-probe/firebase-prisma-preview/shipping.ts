import {z} from 'zod';
import provinces from '../../../apps/services/utility-service/src/app/modules/location/data/provinces.json';
import districts from '../../../apps/services/utility-service/src/app/modules/location/data/districts.json';
import wards from '../../../apps/services/utility-service/src/app/modules/location/data/wards.json';
import {ApiError} from './backend';

export const area=z.object({provinceId:z.int().positive(),districtId:z.int().positive(),wardId:z.int().positive()}).strict();
type Area=z.infer<typeof area>;
const mapName=({id,name}:{id:number;name:string})=>({id,name});
export function locations(provinceId?:number,districtId?:number){
  if(provinceId===undefined&&districtId===undefined)return provinces.map(mapName);
  const selected=districts.filter(d=>d.provinceId===provinceId);
  if(!selected.length)throw new ApiError(400,'area');
  if(districtId===undefined)return selected.map(mapName);
  if(!selected.some(d=>d.id===districtId))throw new ApiError(400,'area');
  return wards.filter(w=>w.districtId===districtId&&w.provinceId===provinceId).map(mapName);
}
export function addressFor(input:unknown,street:string){
  const result=area.safeParse(input);
  if(!result.success)throw new ApiError(400,'area');
  const {provinceId,districtId,wardId}=result.data;
  const p=provinces.find(x=>x.id===provinceId);
  const d=districts.find(x=>x.id===districtId&&x.provinceId===provinceId);
  const w=wards.find(x=>x.id===wardId&&x.districtId===districtId&&x.provinceId===provinceId);
  if(!p||!d||!w)throw new ApiError(400,'area');
  return {...result.data,address:[street.trim(),w.name,d.name,p.name].filter(Boolean).join(', ')};
}
export function pickup(shop:{pickupProvinceId:number|null;pickupDistrictId:number|null;pickupWardId:number|null;fixture:boolean}){
  if(shop.fixture&&!shop.pickupProvinceId&&!shop.pickupDistrictId&&!shop.pickupWardId)
    return addressFor({provinceId:202,districtId:1442,wardId:20101},'');
  return addressFor({provinceId:shop.pickupProvinceId,districtId:shop.pickupDistrictId,wardId:shop.pickupWardId},'');
}
// Preview only. No carrier requests or shipment creation.
export function shippingRate(from:Area,to:Area,grams:number,merchandise:number){
  if(!Number.isSafeInteger(grams)||grams<1||grams>1000000)throw new ApiError(409,'weight');
  const base=from.provinceId!==to.provinceId?30000:from.districtId!==to.districtId?20000:15000;
  const gross=base+Math.ceil(Math.max(0,grams-1000)/500)*5000;
  const support=merchandise>=500000?Math.min(30000,gross):0;
  return {shippingFee:gross-support,shippingSupport:support,grams};
}
