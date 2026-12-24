/** Works out where Tellus is lit at night (nightMap.ts), away from the page. */
import { nightMap } from "./nightMap";

const data = nightMap();
self.postMessage(data, { transfer: [data.buffer] });
