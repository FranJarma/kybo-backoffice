// Keep recognition on the device, including the Spanish language model.
import {copyFileSync,mkdirSync} from "node:fs";
import {basename} from "node:path";
const dir="public/ocr-v6";
mkdirSync(dir,{recursive:true});
for(const file of ["tesseract.js/dist/worker.min.js","tesseract.js-core/tesseract-core-lstm.wasm.js","@tesseract.js-data/spa/4.0.0_best_int/spa.traineddata.gz"]){
 copyFileSync("node_modules/"+file,dir+"/"+basename(file));
}
