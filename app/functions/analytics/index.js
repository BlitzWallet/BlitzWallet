import { USDB_TOKEN_ID } from '../../constants';
import {
  convertToDecimals,
  microsToDollars,
  satsToDollars,
} from '../spark/swapAmountUtils';

export function getDollarsFromTx(tx, currentPrice = 0, direction) {
  try {
    const details = JSON.parse(tx.details);
    let amount = 0;

    if (details.LRC20Token === USDB_TOKEN_ID) {
      amount = convertToDecimals(microsToDollars(details.amount));
    }

    if (direction === 'OUTGOING') {
      amount += convertToDecimals(
        satsToDollars(
          Number(details.totalFee || details.fee || 0),
          currentPrice,
        ),
      );
    }

    return convertToDecimals(amount);
  } catch (err) {
    return 0;
  }
}

export function getSatsFromTx(tx, currentPrice = 0, direction) {
  try {
    const details = JSON.parse(tx.details);
    let amount = 0;

    if (!details.isLRC20Payment) {
      amount = Number(details.amount || 0);
    }

    if (direction === 'OUTGOING') {
      amount += Number(details.totalFee || details.fee || 0);
    }
    return Math.round(amount);
  } catch (err) {
    return 0;
  }
}
