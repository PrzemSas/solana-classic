import { proxy } from '../lib/discovery.js'
export default (req, res) => proxy(req, res, 'listing')
