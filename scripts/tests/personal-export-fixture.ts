import { budget, id, json } from "./mutation-fixture.js";
import { themeDataFixture } from "../../packages/core/tests/theme-data-fixture.js";
export function personalExportSeedWithImage(
  image: {
    sha256: string;
    byteSize: number;
    width: number;
    height: number;
  } = { sha256: "a".repeat(64), byteSize: 100, width: 1, height: 1 },
) {
  return `
  INSERT INTO public.user_settings(user_id) VALUES('${id(1)}') ON CONFLICT DO NOTHING;
  INSERT INTO public.file_objects(id,owner_user_id,kind,state,mime_type,sha256,byte_size,width,height,confirmed_at)
    VALUES('${id(50001)}','${id(1)}','image','confirmed','image/png',${json(image.sha256)}#>>'{}',${image.byteSize},${image.width},${image.height},clock_timestamp()),
    ('${id(50002)}','${id(2)}','image','confirmed','image/png',repeat('b',64),100,1,1,clock_timestamp());
  INSERT INTO public.user_themes(id,owner_user_id,name,theme_data) VALUES('${id(50003)}','${id(1)}','Synthetic theme',${json(themeDataFixture())});
  INSERT INTO public.icon_sets(id,owner_user_id,name) VALUES('${id(50004)}','${id(1)}','Synthetic icons');
  INSERT INTO public.icon_set_items(id,owner_user_id,icon_set_id,key,name,object_id,status,generated_at)
    VALUES('${id(50005)}','${id(1)}','${id(50004)}','synthetic','Synthetic icon','${id(50001)}','generated',clock_timestamp());
  INSERT INTO public.user_icon_overrides(id,owner_user_id,icon_set_id,key,is_addition,object_id)
    VALUES('${id(50006)}','${id(1)}','${id(50004)}','extra',true,'${id(50001)}');
  INSERT INTO public.product_records(id,owner_user_id,gtin,gtin_provenance,name,name_provenance,size_quantity,size_unit,pack_count,size_provenance,photo_id,photo_provenance)
    VALUES('${id(50007)}','${id(1)}','00000000000017','typed','Synthetic á🌲','typed',123.12345678,'g',9007199254740991,'typed','${id(50001)}','camera_read');
  INSERT INTO public.product_pairings(id,owner_user_id,merchant_key,abbreviation,gtin,provenance)
    VALUES('${id(50008)}','${id(1)}','synthetic','item','00000000000017','typed');
  INSERT INTO public.product_names(id,owner_user_id,gtin,name,provenance) VALUES('${id(50009)}','${id(1)}','00000000000017','Synthetic name','typed');
  INSERT INTO public.notification_preferences(user_id) VALUES('${id(1)}') ON CONFLICT DO NOTHING;
  INSERT INTO public.notification_kind_preferences(user_id,kind,enabled) VALUES('${id(1)}','system',false);
  INSERT INTO public.notifications(id,recipient_id,kind,parameters) VALUES('${id(50010)}','${id(1)}','system','{"version":1,"message":"Synthetic notice"}');
  INSERT INTO public.user_budget_sort(user_id,budget_id,sort_order) VALUES('${id(1)}','${budget}',123.12345678);
`;
}
export const personalExportSeed = personalExportSeedWithImage();
