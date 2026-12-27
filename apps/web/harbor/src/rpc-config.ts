export const publicRpc = 'https://solanaclassic.io/rpc'
export const rpcMode: string = 'trades'
export const modeLabel = rpcMode === 'trades' ? 'Reads, simulation and swaps' : rpcMode === 'simulate' ? 'Reads and simulation' : 'Read only'
export const rpcCurl = "curl -fsS " + publicRpc + " \\\n  -H 'Content-Type: application/json' \\\n  --data '" + JSON.stringify({jsonrpc:'2.0',id:1,method:'getGenesisHash',params:[]}) + "'"
