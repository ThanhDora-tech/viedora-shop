import {CatalogPage,type Filters} from '../../search/CatalogPage';
export default async function Shop({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<Filters>}){
  return <CatalogPage shop={(await params).id} query={await searchParams}/>;
}
