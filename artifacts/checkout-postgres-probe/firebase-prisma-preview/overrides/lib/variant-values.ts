export type Variant={value:string;options:string[]};
export const maxSKUs=50;
export function valuesFor(variants:Variant[]):string[]|null{
  const seen=new Set<string>();
  let values=[''];
  for(const group of variants){
    const key=group.value.trim().normalize('NFC').toLowerCase();
    const options=group.options.map(o=>o.trim().normalize('NFC'));
    if(!key||seen.has(key)||!options.length||options.some(o=>!o||o.includes(','))||
        new Set(options.map(o=>o.toLowerCase())).size!==options.length||values.length*options.length>maxSKUs)return null;
    seen.add(key);
    values=values.flatMap(v=>options.map(o=>v?v+'-'+o:o));
  }
  return new Set(values.map(v=>v.toLowerCase())).size===values.length?values:null;
}
