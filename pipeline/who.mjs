// 지금 요청을 보낸 사용자. 서버가 요청마다 넣고, 파이프라인 안쪽(AI 호출 등)에서 읽는다
import { AsyncLocalStorage } from "node:async_hooks";
export const OWNER = { id: "owner", name: "", admin: true };
export const ctx = new AsyncLocalStorage();
export const me = () => ctx.getStore() || OWNER;
