const uuid='[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const product=new RegExp('^/product/'+uuid+'(?:[?]sku='+uuid+'&qty=[1-9][0-9]{0,2})?$','i');
const payment=new RegExp('^/payment[?](?:job='+uuid+'|items='+uuid+'(?:,'+uuid+'){0,19})$','i');

const messages=new RegExp('^/messages(?:[?](?:shop|thread)='+uuid+')?$','i');
export function customerPath(value:unknown){
  if(typeof value!=='string'||value.length>800)return;
  if(messages.test(value)||value==='/notifications')return value;
  if(['/cart','/profile','/profile/merchant','/profile/password','/profile/addresses'].includes(value)||product.test(value)||payment.test(value))return value;
}
export function loginPath(value:unknown,message?:string){
  const path=customerPath(value);
  const query=new URLSearchParams();
  if(message)query.set('message',message);
  if(path)query.set('returnTo',path);
  return '/firebase-preview'+(query.size?'?'+query:'');
}
