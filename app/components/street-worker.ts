/** The streets' tiles made off the page's thread: street-maker.ts, in a worker of its own. */
import { type FromStreets, StreetMaker, type ToStreets } from "./street-maker";

type WorkerScope = {
  postMessage: (message: FromStreets, transfer: Transferable[]) => void;
  onmessage: ((event: MessageEvent<ToStreets>) => void) | null;
};
const scope = self as unknown as WorkerScope;
const maker = new StreetMaker((message, transfer) => scope.postMessage(message, transfer));
scope.onmessage = ({ data }) => maker.tell(data);
