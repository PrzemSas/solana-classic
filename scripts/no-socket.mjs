// Only static transaction primitives are bundled. No web3.Connection client.
export class CommonClient { constructor(){throw Error('Use the pinned HTTP transport.')} }
export {CommonClient as WebSocket, CommonClient as default}
