import i18next from 'i18next';
import { sha256 } from '@noble/hashes/sha2';
import { keccak_256 } from '@noble/hashes/sha3';
import { bytesToHex } from '@noble/hashes/utils';
import {
  IS_BLITZ_URL_REGEX,
  PAYLINK_DEEPLINK_REGEX,
  WEBSITE_REGEX,
} from '../../constants';
import testURLForInvoice from '../testURLForInvoice';
import { convertMerchantQRToLightningAddress } from './getMerchantAddress';
import { isNWCAuthRequestURL } from '../nwc/walletAuth';

const EVM_REGEX = /^0x[0-9a-fA-F]{40}$/;
const TRON_REGEX = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
const SOLANA_REGEX = /^[1-9A-HJ-NP-Za-km-z]{43,44}$/;

// URI scheme regexes
const EVM_URI_REGEX =
  /^[a-z][a-z0-9+ .-]*:(?:pay-)?(0x[0-9a-fA-F]{40})(?:@\d+)?(?:\/([^?]*))?(?:\?(.*))?$/i;
const SOLANA_URI_REGEX = /^solana:([1-9A-HJ-NP-Za-km-z]{32,44})(?:\?(.*))?$/;
const TRON_URI_REGEX = /^tron:(T[1-9A-HJ-NP-Za-km-z]{33})(?:\?(.*))?$/;

const EVM_TOKEN_MAP = {
  // Ethereum
  '0xdac17f958d2ee523a2206206994597c13d831ec7': {
    asset: 'USDT',
    chain: 'ethereum',
    chainLabel: 'Ethereum',
  },
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': {
    asset: 'USDC',
    chain: 'ethereum',
    chainLabel: 'Ethereum',
  },
  // Arbitrum
  '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9': {
    asset: 'USDT',
    chain: 'arbitrum',
    chainLabel: 'Arbitrum',
  },
  '0xaf88d065e77c8cc2239327c5edb3a432268e5831': {
    asset: 'USDC',
    chain: 'arbitrum',
    chainLabel: 'Arbitrum',
  },
  // Base
  '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': {
    asset: 'USDC',
    chain: 'base',
    chainLabel: 'Base',
  },
  // Optimism
  '0x94b008aa00579c1307b0ef2c499ad98a8ce58e58': {
    asset: 'USDT',
    chain: 'optimism',
    chainLabel: 'Optimism',
  },
  '0x0b2c639c533813f4aa9d7837caf62653d097ff85': {
    asset: 'USDC',
    chain: 'optimism',
    chainLabel: 'Optimism',
  },
  // Polygon
  '0xc2132d05d31c914a87c6611c10748aeb04b58e8f': {
    asset: 'USDT',
    chain: 'polygon',
    chainLabel: 'Polygon',
  },
  '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359': {
    asset: 'USDC',
    chain: 'polygon',
    chainLabel: 'Polygon',
  },
  // BNB Smart Chain
  '0x55d398326f99059ff775485246999027b3197955': {
    asset: 'USDT',
    chain: 'bsc',
    chainLabel: 'Binance',
  },
  '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d': {
    asset: 'USDC',
    chain: 'bsc',
    chainLabel: 'Binance',
  },
};

// Solana SPL token mints
const SOLANA_TOKEN_MAP = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: {
    asset: 'USDC',
    chain: 'solana',
    chainLabel: 'Solana',
  },
};

// Tron TRC-20 contracts
const TRON_TOKEN_MAP = {
  TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t: {
    asset: 'USDT',
    chain: 'tron',
    chainLabel: 'Tron',
  },
};

function parseQueryString(qs) {
  if (!qs) return {};
  return qs.split('&').reduce((acc, pair) => {
    const [k, v] = pair.split('=');
    if (k) acc[decodeURIComponent(k)] = decodeURIComponent(v ?? '');
    return acc;
  }, {});
}

// Mixed-case addresses must match their EIP-55 checksum; all-lower/upper carry none.
function isValidEvmAddress(address) {
  if (!EVM_REGEX.test(address)) return false;
  const hex = address.slice(2);
  if (hex === hex.toLowerCase() || hex === hex.toUpperCase()) return true;
  const hash = bytesToHex(keccak_256(hex.toLowerCase()));
  return [...hex].every(
    (c, i) =>
      c === (parseInt(hash[i], 16) >= 8 ? c.toUpperCase() : c.toLowerCase()),
  );
}

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

// Base58 string -> bytes, or null on a bad character.
function base58Decode(str) {
  let n = 0n;
  for (const c of str) {
    const i = BASE58.indexOf(c);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  let hex = n === 0n ? '' : n.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  const bytes = (hex.match(/../g) ?? []).map(h => parseInt(h, 16));
  const leadingZeros = str.length - str.replace(/^1+/, '').length;
  return Uint8Array.from([...new Array(leadingZeros).fill(0), ...bytes]);
}

// A Solana address is a base58-encoded 32-byte public key.
function isValidSolanaAddress(address) {
  return base58Decode(address)?.length === 32;
}

// A Tron address is Base58Check: 0x41 + 20 bytes + 4-byte double-SHA256 checksum.
function isValidTronAddress(address) {
  const bytes = base58Decode(address);
  if (bytes?.length !== 25 || bytes[0] !== 0x41) return false;
  const checksum = sha256(sha256(bytes.slice(0, 21)));
  return bytes.slice(21).every((b, i) => b === checksum[i]);
}

// Solana Pay amount: plain positive decimal in token units (no scientific notation).
function parseDecimalAmount(str) {
  if (!/^\d+(\.\d+)?$/.test(str ?? '') || !/[1-9]/.test(str)) return null;
  // Canonical form ('12.50' -> '12.5', '007' -> '7'); not Number(), which loses digits.
  return str
    .replace(/^0+(?=\d)/, '')
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '');
}

// EIP-681 number: digits[.digits][e digits] -> BigInt, or null if not a whole number.
function parseUint(str) {
  const m = /^(\d+)(?:\.(\d+))?(?:[eE](\d+))?$/.exec(str ?? '');
  if (!m) return null;
  const [, int, frac = '', exp = '0'] = m;
  if (Number(exp) > 77) return null; // uint256 max is ~1.16e77
  const shift = Number(exp) - frac.length;
  let digits = int + frac;
  if (shift >= 0) digits += '0'.repeat(shift);
  else if (/^0*$/.test(digits.slice(shift))) digits = digits.slice(0, shift);
  else return null; // fractional wei/units
  const value = BigInt(digits);
  return value < 2n ** 256n ? value : null;
}

// 1500001n, 6 -> '1.500001'; 0n -> null (no prefill)
function rawUnitsToDecimal(raw, decimals) {
  if (raw <= 0n) return null;
  const base = 10n ** BigInt(decimals);
  const frac = (raw % base)
    .toString()
    .padStart(decimals, '0')
    .replace(/0+$/, '');
  return `${raw / base}${frac ? `.${frac}` : ''}`;
}

export default function handlePreSendPageParsing(data) {
  try {
    if (!data) throw new Error(i18next.t('errormessages.invalidData'));

    const trimmed = data.trim();

    if (isNWCAuthRequestURL(trimmed)) {
      return { didWork: true, error: null, btcAdress: trimmed };
    }

    if (EVM_REGEX.test(trimmed)) {
      if (!isValidEvmAddress(trimmed))
        throw new Error(i18next.t('errormessages.invalidData'));
      return {
        didWork: true,
        error: null,
        isExternalChain: true,
        address: trimmed,
        chainFamily: 'EVM',
      };
    }
    if (TRON_REGEX.test(trimmed)) {
      if (!isValidTronAddress(trimmed))
        throw new Error(i18next.t('errormessages.invalidData'));
      return {
        didWork: true,
        error: null,
        isExternalChain: true,
        address: trimmed,
        chainFamily: 'Tron',
      };
    }

    // evm-chain-label:0xAddress[?token=0xContract&amount=X]
    const evmMatch = EVM_URI_REGEX.exec(trimmed);
    if (evmMatch) {
      if (!isValidEvmAddress(evmMatch[1]))
        throw new Error(i18next.t('errormessages.invalidData'));
      let recipient = evmMatch[1];
      const fn = evmMatch[2];
      const params = parseQueryString(evmMatch[3]);
      let tokenContract = params.token ? params.token.toLowerCase() : null;
      let amount =
        params.amount && Number(params.amount) > 0
          ? String(Number(params.amount))
          : null;

      // EIP-681 token transfer: ethereum:<contract>[@chainId]/transfer
      //   ?address=<recipient>&uint256=<raw units>
      // The address in the path is the token CONTRACT, not the recipient.
      if (fn) {
        const raw = parseUint(params.uint256);
        if (
          fn !== 'transfer' ||
          !isValidEvmAddress(params.address ?? '') ||
          raw === null
        ) {
          throw new Error(i18next.t('errormessages.invalidData'));
        }
        tokenContract = recipient.toLowerCase();
        recipient = params.address;
        const decimals = EVM_TOKEN_MAP[tokenContract]?.chain === 'bsc' ? 18 : 6;
        amount = rawUnitsToDecimal(raw, decimals);
      }

      if (tokenContract) {
        const resolvedToken = EVM_TOKEN_MAP[tokenContract] ?? null;
        return {
          didWork: true,
          error: null,
          isExternalChain: true,
          address: recipient,
          chainFamily: 'EVM',
          resolvedToken,
          prefillAmount: amount,
          unsupportedTokenAddress: resolvedToken ? null : tokenContract,
        };
      }

      return {
        didWork: true,
        error: null,
        isExternalChain: true,
        address: recipient,
        chainFamily: 'EVM',
      };
    }

    // solana: URI (Solana Pay)
    const solanaUriMatch = SOLANA_URI_REGEX.exec(trimmed);
    if (solanaUriMatch) {
      const recipient = solanaUriMatch[1];
      if (!isValidSolanaAddress(recipient))
        throw new Error(i18next.t('errormessages.invalidData'));
      const params = parseQueryString(solanaUriMatch[2]);
      const splToken = params['token'] ?? params['spl-token'] ?? null;
      const amount = parseDecimalAmount(params.amount);

      console.log(solanaUriMatch, recipient, params, splToken, amount);

      if (splToken) {
        const resolvedToken = SOLANA_TOKEN_MAP[splToken] ?? null;
        return {
          didWork: true,
          error: null,
          isExternalChain: true,
          address: recipient,
          chainFamily: 'Solana',
          resolvedToken,
          prefillAmount: amount,
          unsupportedTokenAddress: resolvedToken ? null : splToken,
        };
      }
      return {
        didWork: true,
        error: null,
        isExternalChain: true,
        address: recipient,
        chainFamily: 'Solana',
      };
    }

    // tron: URI
    const tronUriMatch = TRON_URI_REGEX.exec(trimmed);
    if (tronUriMatch) {
      const recipient = tronUriMatch[1];
      if (!isValidTronAddress(recipient))
        throw new Error(i18next.t('errormessages.invalidData'));
      const params = parseQueryString(tronUriMatch[2]);
      const splToken = params['token'] ?? params['spl-token'] ?? null;
      const amount =
        params.amount && Number(params.amount) > 0
          ? String(Number(params.amount))
          : null;

      if (splToken) {
        const resolvedToken = TRON_TOKEN_MAP[splToken] ?? null;
        return {
          didWork: true,
          error: null,
          isExternalChain: true,
          address: recipient,
          chainFamily: 'Tron',
          resolvedToken,
          prefillAmount: amount,
          unsupportedTokenAddress: resolvedToken ? null : splToken,
        };
      }
      return {
        didWork: true,
        error: null,
        isExternalChain: true,
        address: recipient,
        chainFamily: 'Tron',
      };
    }

    // A shared paylink URL, in the form decodeSendAddress reads.
    if (PAYLINK_DEEPLINK_REGEX.test(trimmed)) {
      const payLinkId = trimmed.match(/paylink\/([A-Za-z0-9]{9})/)[1];
      return {
        didWork: true,
        error: null,
        btcAdress: `paylink://${payLinkId}`,
      };
    }

    if (WEBSITE_REGEX.test(data)) {
      if (IS_BLITZ_URL_REGEX.test(data))
        throw new Error(i18next.t('errormessages.invalidData'));
      const invoice = testURLForInvoice(data);

      if (!invoice) {
        return {
          didWork: true,
          error: null,
          navigateToWebView: true,
          webViewURL: data,
        };
      }
      return { didWork: true, error: null, btcAdress: invoice };
    }

    const merchantLNAddress = convertMerchantQRToLightningAddress({
      qrContent: data,
      network: process.env.BOLTZ_ENVIRONMENT,
    });

    if (
      !merchantLNAddress &&
      SOLANA_REGEX.test(trimmed) &&
      isValidSolanaAddress(trimmed)
    ) {
      return {
        didWork: true,
        error: null,
        isExternalChain: true,
        address: trimmed,
        chainFamily: 'Solana',
      };
    }

    return {
      didWork: true,
      error: null,
      btcAdress: merchantLNAddress || data,
    };
  } catch (error) {
    return { didWork: false, error: error.message };
  }
}
