import regions from "../components/catalog/entrega/ubigeo.json";
import { districts } from "./delivery-quote";
import localListings from "./shalom-lima-offices.json";
import listings from "./shalom-offices.json";

// Public destination offices, cross-checked on 2026-12-24 with
// https://shalom.com.pe/agencias and https://shalom.com.pe/tarifas (terrestre).
// A snapshot keeps checkout independent of carrier uptime and browser automation.
// Metropolitan offices are grouped by the district in the public Shalom directory
// (shalom.com.pe/data/agencias/manifest.json, public destinations, 2026-12-28).
// Keep closed orders readable even after an office changes.
const areas = new Map<string, string>();
for (const [department, province, names] of regions) {
  const area = province === department ? department : province + " · " + department;
  for (const name of names.split("|")) areas.set(JSON.stringify([name,area]),department);
}
const directory = new Map(Object.entries(listings));
const metroOffices = new Map(Object.entries(localListings));
const metroDistricts = new Map(districts.map(({name, area}) => [name, area]));

export function isMetroDistrict(district: string, area: string) {
  return metroDistricts.get(district) === area;
}

export function agencySearchKey(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
}

export function shalomOffices(district: string, area: string) {
  if (isMetroDistrict(district, area)) {
    return (metroOffices.get(district) ?? []).map(([name, address]) => ({
      name, address, key: agencySearchKey([district, name, address].join(" ")), rank: 0,
    }));
  }
  const region = areas.get(JSON.stringify([district,area]));
  const offices = region && directory.get(region);
  if (!offices) return [];
  const query = agencySearchKey(district);
  const province = agencySearchKey(area.split(" · ")[0]);
  return offices.map(([name,address]) => {
    const key = agencySearchKey(name+" "+address);
    const rank = key.includes(query) ? 0 : key.includes(province) ? 1 : 2;
    return {name,address,key,rank};
  }).sort((a,b)=>a.rank-b.rank);
}
