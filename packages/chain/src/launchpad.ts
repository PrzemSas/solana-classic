import { Buffer } from 'buffer'
import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js'

export const LAUNCHPAD_TOKEN_PROGRAM = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')
export const LAUNCH_FEE = 100_000_000n
export const MIN_LIQUIDITY = 100_000_000n
export const LOCK_SECONDS = 604_800
export const TOKEN_SUPPLY = 1_000_000_000_000_000n
export const REWARD_SCALE = 1_000_000_000_000_000_000n
export const VIRTUAL_NATIVE = 30_000_000_000n
export const VIRTUAL_TOKENS = 73_000_000_000_000n
export const GRADUATION_TOKENS = 200_000_000_000_000n
export const POOL_SIZE = 155
export const PRICED_POOL_SIZE = 163
const u64 = (value: bigint) => {
  const bytes = Buffer.alloc(8)
  bytes.writeBigUInt64LE(value)
  return bytes
}
const i64 = (value: bigint) => {
  const bytes = Buffer.alloc(8)
  bytes.writeBigInt64LE(value)
  return bytes
}
const u128 = (data: Buffer, offset: number) =>
  data.readBigUInt64LE(offset) + (data.readBigUInt64LE(offset + 8) << 64n)
const meta = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner })

export type LaunchpadConfig = {
  treasury: string
  totalLocked: bigint
  rewardIndex: bigint
  totalFees: bigint
  lockerFees: bigint
  rewardsPaid: bigint
  launches: bigint
  volume: bigint
}
export type LaunchpadMetadata = {
  imageHash: string
  description: string
  website: string
  twitter: string
  telegram: string
}
export type LaunchpadPool = {
  origin?: string
  address: string
  mint: string
  creator: string
  name: string
  symbol: string
  art: number
  accountSize?: number
  curve: boolean
  graduated: boolean
  createdAt: number
  nativeReserve: bigint
  virtualNative?: bigint
  tokenReserve: bigint
  volume: bigint
  trades: bigint
  metadata?: LaunchpadMetadata
}
export type LaunchpadPosition = {
  owner: string
  amount: bigint
  unlockAt: number
  rewardIndex: bigint
  accrued: bigint
  remainder: bigint
  claimed: bigint
}
export function classicLaunchpad(program: PublicKey) {
  if (program.equals(PublicKey.default)) throw new Error('Missing launchpad program')
  const pda = (...seeds: Uint8Array[]) => PublicKey.findProgramAddressSync(seeds, program)[0]
  const launchpadConfigAddress = () => pda(Buffer.from('config'))
  const launchpadPoolAddress = (mint: PublicKey) => pda(Buffer.from('pool'), mint.toBytes())
  const launchpadVaultAddress = (mint: PublicKey) => pda(Buffer.from('tokens'), mint.toBytes())
  const launchpadHoldingAddress = (mint: PublicKey, owner: PublicKey) =>
    pda(Buffer.from('holding'), mint.toBytes(), owner.toBytes())
  const launchpadPositionAddress = (owner: PublicKey) => pda(Buffer.from('lock'), owner.toBytes())
  const migrationTargetAddress = () => pda(Buffer.from('migration-target'))
  const launchpadMetadataAddress = (mint: PublicKey) => pda(Buffer.from('metadata'), mint.toBytes())

  function decodeLaunchpadMetadata(data: Buffer, mint: string): LaunchpadMetadata {
    if (
      data.subarray(0, 8).toString() !== 'SCMET001' ||
      new PublicKey(data.subarray(8, 40)).toBase58() !== mint
    )
      throw new Error('Invalid token metadata.')
    let offset = 72
    const string = () => {
      const length = data.readUInt32LE(offset)
      offset += 4
      if (length > 280 || offset + length > data.length) throw new Error('Invalid metadata text.')
      const value = data.subarray(offset, offset + length).toString()
      offset += length
      return value
    }
    return {
      imageHash: data.subarray(40, 72).toString('hex'),
      description: string(),
      website: string(),
      twitter: string(),
      telegram: string(),
    }
  }
  function launchpadMetadataInstruction(owner: PublicKey, mint: PublicKey, metadata: LaunchpadMetadata) {
    if (!/^[a-f0-9]{64}$/.test(metadata.imageHash)) throw new Error('Upload a token image first.')
    const texts = [metadata.description, metadata.website, metadata.twitter, metadata.telegram]
    const encoded = texts.map((text, index) => {
      const bytes = Buffer.from(text)
      if (
        bytes.length > (index ? 96 : 280) ||
        text.includes('\0') ||
        (index && text && new URL(text).protocol !== 'https:')
      )
        throw new Error('Description is limited to 280 bytes. Links must use HTTPS and fit within 96 bytes.')
      const length = Buffer.alloc(4)
      length.writeUInt32LE(bytes.length)
      return Buffer.concat([length, bytes])
    })
    return new TransactionInstruction({
      programId: program,
      keys: [
        meta(owner, true, true),
        meta(launchpadConfigAddress()),
        meta(launchpadPoolAddress(mint)),
        meta(launchpadMetadataAddress(mint), true),
        meta(SystemProgram.programId),
      ],
      data: Buffer.concat([Buffer.from([8]), Buffer.from(metadata.imageHash, 'hex'), ...encoded]),
    })
  }

  function decodeLaunchpadConfig(data: Buffer): LaunchpadConfig {
    if (data.length !== 104 || data.subarray(0, 8).toString() !== 'SCPAD001')
      throw new Error('Invalid launchpad configuration.')
    return {
      treasury: new PublicKey(data.subarray(8, 40)).toBase58(),
      totalLocked: data.readBigUInt64LE(40),
      rewardIndex: u128(data, 48),
      totalFees: data.readBigUInt64LE(64),
      lockerFees: data.readBigUInt64LE(72),
      rewardsPaid: data.readBigUInt64LE(80),
      launches: data.readBigUInt64LE(88),
      volume: data.readBigUInt64LE(96),
    }
  }
  function decodeLaunchpadPool(address: string, data: Buffer): LaunchpadPool {
    if (![POOL_SIZE, PRICED_POOL_SIZE].includes(data.length) || data.subarray(0, 8).toString() !== 'SCPOL001')
      throw new Error('Invalid launchpad pool.')
    const mint = new PublicKey(data.subarray(8, 40)).toBase58()
    if (launchpadPoolAddress(new PublicKey(mint)).toBase58() !== address)
      throw new Error('Pool address mismatch.')
    return {
      address,
      mint,
      creator: new PublicKey(data.subarray(40, 72)).toBase58(),
      name: data.subarray(72, 104).toString().replace(/\0+$/, ''),
      symbol: data.subarray(104, 114).toString().replace(/\0+$/, ''),
      art: data[114]! & 3,
      accountSize: data.length,
      curve: (data[114]! & 128) !== 0,
      graduated: (data[114]! & 64) !== 0,
      createdAt: Number(data.readBigInt64LE(115)),
      nativeReserve: data.readBigUInt64LE(123),
      virtualNative: data.length === PRICED_POOL_SIZE ? data.readBigUInt64LE(155) : VIRTUAL_NATIVE,
      tokenReserve: data.readBigUInt64LE(131),
      volume: data.readBigUInt64LE(139),
      trades: data.readBigUInt64LE(147),
    }
  }
  function decodeLaunchpadPosition(data: Buffer): LaunchpadPosition {
    if (data.length !== 104 || data.subarray(0, 8).toString() !== 'SCLOK001')
      throw new Error('Invalid locker position.')
    return {
      owner: new PublicKey(data.subarray(8, 40)).toBase58(),
      amount: data.readBigUInt64LE(40),
      unlockAt: Number(data.readBigInt64LE(48)),
      rewardIndex: u128(data, 56),
      accrued: data.readBigUInt64LE(72),
      remainder: u128(data, 80),
      claimed: data.readBigUInt64LE(96),
    }
  }
  function claimableRewards(config: LaunchpadConfig, position: LaunchpadPosition): bigint {
    return (
      position.accrued +
      (position.amount * (config.rewardIndex - position.rewardIndex) + position.remainder) / REWARD_SCALE
    )
  }
  function migrationRemaining(pool: LaunchpadPool, marketCap: bigint): bigint {
    const virtual = pool.virtualNative ?? VIRTUAL_NATIVE
    if (marketCap <= 0n) throw new Error('Invalid migration target.')
    const product = (pool.nativeReserve + virtual) * (pool.tokenReserve + VIRTUAL_TOKENS)
    const ceil = (a: bigint, b: bigint) => (a + b - 1n) / b
    let low = VIRTUAL_TOKENS + 1n
    let high = pool.tokenReserve + VIRTUAL_TOKENS
    while (low < high) {
      const mid = low + (high - low) / 2n
      const marginalCap = ceil(ceil(product, mid) * TOKEN_SUPPLY, mid)
      if (marginalCap <= marketCap) high = mid
      else low = mid + 1n
    }
    const remaining = low > VIRTUAL_TOKENS ? low - VIRTUAL_TOKENS : 1n
    return remaining < pool.tokenReserve ? remaining : pool.tokenReserve
  }
  function updateMigrationTargetInstruction(owner: PublicKey, marketCap: bigint, expiresAt: number) {
    return new TransactionInstruction({
      programId: program,
      keys: [
        meta(owner, true, true),
        meta(launchpadConfigAddress()),
        meta(migrationTargetAddress(), true),
        meta(SystemProgram.programId),
      ],
      data: Buffer.concat([Buffer.from([10]), u64(marketCap), i64(BigInt(expiresAt))]),
    })
  }
  function quoteLaunchpadTrade(pool: LaunchpadPool, amount: bigint, buying: boolean, marketCap?: bigint) {
    if (amount <= 0n || (!pool.curve && pool.nativeReserve <= 0n) || pool.tokenReserve <= 0n)
      throw new Error('Enter an amount above zero.')
    const remaining = marketCap ? migrationRemaining(pool, marketCap) : GRADUATION_TOKENS
    if (marketCap && pool.curve && remaining === pool.tokenReserve && pool.nativeReserve > 0n)
      pool = { ...pool, curve: false }
    const native = pool.nativeReserve + (pool.curve ? (pool.virtualNative ?? VIRTUAL_NATIVE) : 0n)
    const tokens = pool.tokenReserve + (pool.curve ? VIRTUAL_TOKENS : 0n)
    let fee: bigint
    let received: bigint
    let spent: bigint
    if (buying) {
      let net = pool.curve ? (amount * 10_000n) / 10_100n : amount - (amount * 100n + 9_999n) / 10_000n
      received = (net * tokens) / (native + net)
      if (pool.curve && received > pool.tokenReserve - remaining) {
        received = pool.tokenReserve - remaining
        const denominator = tokens - received
        net = (received * native + denominator - 1n) / denominator
      }
      fee = pool.curve ? (net * 100n + 9_999n) / 10_000n : (amount * 100n + 9_999n) / 10_000n
      spent = net + fee
      if (spent > amount) throw new Error('Quote exceeds the spending limit.')
    } else {
      const gross = (amount * native) / (tokens + amount)
      if (gross > pool.nativeReserve) throw new Error('Sale exceeds the available SOLC reserve.')
      fee = (gross * 100n + 9_999n) / 10_000n
      received = gross - fee
      spent = amount
    }
    if (received <= 0n) throw new Error('Amount is too small after the trading fee.')
    return { received, fee, spent }
  }
  function initializeLaunchpadInstruction(owner: PublicKey) {
    const loader = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111')
    const programData = PublicKey.findProgramAddressSync([program.toBuffer()], loader)[0]
    return new TransactionInstruction({
      programId: program,
      keys: [
        meta(owner, true, true),
        meta(launchpadConfigAddress(), true),
        meta(SystemProgram.programId),
        meta(program),
        meta(programData),
      ],
      data: Buffer.from([0]),
    })
  }
  function launchTokenInstruction(
    owner: PublicKey,
    mint: PublicKey,
    treasury: PublicKey,
    input: {
      name: string
      symbol: string
      art: number
      liquidity?: bigint
      curve?: boolean
      virtualNative?: bigint
    },
  ) {
    const name = Buffer.from(input.name.trim())
    const symbol = Buffer.from(input.symbol.trim())
    if (
      !name.length ||
      name.length > 32 ||
      /[\x00-\x1f\x7f]/.test(input.name) ||
      !/^[A-Za-z0-9]{1,10}$/.test(input.symbol) ||
      !Number.isInteger(input.art) ||
      input.art < 0 ||
      input.art > 3 ||
      (input.curve === false && (input.liquidity ?? 0n) < MIN_LIQUIDITY)
    )
      throw new Error('Use a name up to 32 bytes and a symbol up to 10 letters or numbers.')
    const fixedName = Buffer.alloc(32)
    name.copy(fixedName)
    const fixedSymbol = Buffer.alloc(10)
    symbol.copy(fixedSymbol)
    return new TransactionInstruction({
      programId: program,
      keys: [
        meta(owner, true, true),
        meta(launchpadConfigAddress(), true),
        meta(launchpadPoolAddress(mint), true),
        meta(mint, true, true),
        meta(launchpadVaultAddress(mint), true),
        meta(LAUNCHPAD_TOKEN_PROGRAM),
        meta(SystemProgram.programId),
        meta(treasury, true),
      ],
      data: Buffer.concat([
        Buffer.from([input.curve === false ? 1 : input.virtualNative ? 9 : 7]),
        fixedName,
        fixedSymbol,
        Buffer.from([input.art]),
        ...(input.curve === false
          ? [u64(input.liquidity!)]
          : input.virtualNative
            ? [u64(input.virtualNative)]
            : []),
      ]),
    })
  }
  function launchpadTradeInstruction(
    owner: PublicKey,
    mint: PublicKey,
    treasury: PublicKey,
    buying: boolean,
    amount: bigint,
    minimumOut: bigint,
    deadline: number,
    useMigrationTarget = true,
  ) {
    return new TransactionInstruction({
      programId: program,
      keys: [
        meta(owner, true, true),
        meta(launchpadConfigAddress(), true),
        meta(launchpadPoolAddress(mint), true),
        meta(launchpadVaultAddress(mint), true),
        meta(launchpadHoldingAddress(mint, owner), true),
        meta(mint),
        meta(LAUNCHPAD_TOKEN_PROGRAM),
        meta(SystemProgram.programId),
        meta(treasury, true),
        ...(useMigrationTarget ? [meta(migrationTargetAddress())] : []),
      ],
      data: Buffer.concat([Buffer.from([buying ? 2 : 3]), u64(amount), u64(minimumOut), i64(BigInt(deadline))]),
    })
  }
  function launchpadLockInstruction(owner: PublicKey, action: 'lock' | 'claim' | 'unlock', amount = 0n) {
    return new TransactionInstruction({
      programId: program,
      keys: [
        meta(owner, true, true),
        meta(launchpadConfigAddress(), true),
        meta(launchpadPositionAddress(owner), true),
        meta(SystemProgram.programId),
      ],
      data:
        action === 'lock'
          ? Buffer.concat([Buffer.from([4]), u64(amount)])
          : Buffer.from([action === 'claim' ? 5 : 6]),
    })
  }

  return {
    launchpadConfigAddress,
    launchpadPoolAddress,
    launchpadVaultAddress,
    launchpadHoldingAddress,
    launchpadPositionAddress,
    migrationTargetAddress,
    launchpadMetadataAddress,
    decodeLaunchpadMetadata,
    launchpadMetadataInstruction,
    decodeLaunchpadConfig,
    decodeLaunchpadPool,
    decodeLaunchpadPosition,
    claimableRewards,
    migrationRemaining,
    updateMigrationTargetInstruction,
    quoteLaunchpadTrade,
    initializeLaunchpadInstruction,
    launchTokenInstruction,
    launchpadTradeInstruction,
    launchpadLockInstruction,
  }
}
