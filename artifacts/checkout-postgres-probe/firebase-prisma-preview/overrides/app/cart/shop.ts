import {loginPath} from '../../lib/return-path';
export type Item={id:string;productId:string;skuId:string;shopId:string;shop:string;name:string;variant:string;
  price:number;stock:number;quantity:number;active:boolean};
export type Cart={items:Item[];offers:Item[];open:{id:string;amount:number|null;state:string}[]};
export type Payment={id:string;state:string;method:string;canPay:boolean;amount:number;
  orders:{id:string;code:string;status:string;paymentStatus:string;grandTotal:number}[]};
export const money=(amount:number)=>amount.toLocaleString('vi-VN')+' ₫';
export const notice='Không phát sinh giao dịch hoặc giao hàng thật.';
export const shopName=(item:Item)=>item.shop+' · '+item.shopId.slice(0,6).toUpperCase();
export const grid='grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] items-start';
export const wrap='container-page py-6 space-y-4';
export const field='mt-1 w-full rounded-lg border border-border-subtle bg-white px-3 py-2 text-sm';
import {budgetMessages} from '../../lib/budget-messages';
const messages:Record<string,string>={
  ...budgetMessages,
  'demo-stale':'Dữ liệu demo đã được làm mới. Vui lòng tải lại trang và đăng nhập lại.',
  'address-input':'Vui lòng kiểm tra tên, số điện thoại và địa chỉ.',
  'address-missing':'Địa chỉ không còn trong sổ. Hãy tải lại trang để chọn địa chỉ khác.',
  'address-conflict':'Địa chỉ đã thay đổi. Hãy tải lại trang để kiểm tra.',
  'address-private':'Chỉ tài khoản cá nhân mới có thể lưu địa chỉ.',
  area:'Vui lòng kiểm tra lại khu vực nhận hàng.',
  weight:'Không thể tính phí với khối lượng này. Vui lòng kiểm tra lại giỏ hàng.',
  cart:'Giỏ hàng đã thay đổi. Vui lòng tải lại giỏ hàng.',
  stock:'Không còn đủ hàng. Hãy cập nhật số lượng trong giỏ.',
  product:'Sản phẩm không còn bán.', 'seller-suspended':'Cửa hàng đang tạm ngừng bán.',
  voucher:'Mã giảm giá không hợp lệ hoặc đã được sử dụng.', 'voucher-limit':'Mã giảm giá đã hết lượt.',
  balance:'Số dư ví không đủ.',receiver:'Vui lòng kiểm tra thông tin nhận hàng.',
  'quote-changed':'Giá hoặc số lượng đã thay đổi. Vui lòng kiểm tra lại giỏ hàng.',
  'payment-changed':'Trạng thái hoặc số tiền đã thay đổi. Vui lòng tải lại để kiểm tra.',
  'idempotency-conflict':'Lượt đặt hàng này đã được ghi nhận. Hãy kiểm tra đơn hàng.',
  'cart-input':'Kiểm tra số xu và sản phẩm đã chọn.',
};
export async function request(body?:object,path='cart',returnTo?:string){
  const response=await fetch('/api/firebase-preview/'+path,{cache:'no-store',...(body?{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  if(response.status===401){location.assign(loginPath(returnTo??location.pathname+location.search));throw new Error('Phiên đăng nhập đã hết hạn.');}
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data)throw new Error(messages[data?.error]??'Chưa nhận được kết quả. Hãy kiểm tra đơn hàng trước khi thử lại.');
  return data;
}
export const explain=(e:unknown)=>e instanceof Error&&!(e instanceof TypeError)?e.message:'Kết nối bị gián đoạn. Hãy kiểm tra đơn hàng và thử lại.';
