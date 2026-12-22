import {portal} from '../../lib/firebase-preview';
import {ChatPanel} from './ChatPanel';

export default async function Messages({searchParams}:{searchParams:Promise<{thread?:string;shop?:string}>}){
  const {thread,shop}=await searchParams;
  const query=new URLSearchParams();
  if(thread!==undefined)query.set('thread',thread);
  if(shop!==undefined)query.set('shop',shop);
  return <ChatPanel key={query.toString()} query={query.toString()} customer={portal==='customer'}/>;
}
