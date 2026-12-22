import {CatalogPage,type Filters} from './CatalogPage';
export default async function Search({searchParams}:{searchParams:Promise<Filters>}){
  return <CatalogPage query={await searchParams}/>;
}
