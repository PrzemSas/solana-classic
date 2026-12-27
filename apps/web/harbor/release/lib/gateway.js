// Read upstream settings on the server only, before sending any request.
export function gateway() {
  const origin = process.env.CLASSIC_GATEWAY_ORIGIN
  if (!origin || !origin.startsWith('https://') || new URL(origin).origin !== origin ||
      origin === 'https://solanaclassic.io') {
    throw Error('The upstream gateway is unavailable.')
  }
  return origin
}
