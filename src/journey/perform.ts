import { activate, chooseRadio, fillIn, selectOption, tickCheckbox } from './actions.ts';
import { TEST_DATA } from './testData.ts';
import type { Action, Keyboard } from './types.ts';

// Match actions, not every mention of an order ("Review order", "Purchase history").
// A plain "Checkout" or "Continue to payment" still has to be reachable.
const orderLabels = [
  /\b(place|submit|confirm|complete|finish)\b.*\b(order|purchase)\b/,
  /\bpay\b|\b(buy|order|purchase) now\b/,
  /^(buy|purchase)( (for|with|this)\b| \d|$)/,
  /\b(complete|finish|confirm|submit) (your |my )?(check ?out|payment(?! methods?\b))\b/,
  /\b(pagar|comprar (ahora|agora)|realizar (el )?pedido|confirmar (el )?pedido|finalizar (a )?compra)\b/, // Spanish, Portuguese
  /\b(valider la commande|passer la commande|commander et payer)\b/, // French
  /^(payer|commander)( maintenant\b| avec\b| \d|$)/,
  /\b(jetzt kaufen|(zahlungs|kosten)pflichtig bestellen|jetzt bestellen|bezahlen)\b/, // German
  /\b(paga ora|conferma (l )?ordine|effettua (l )?ordine)\b/, // Italian
  // A word boundary would miss these scripts, including labels without spaces.
  /^(今すぐ)?購入$|(注文|購入|支払い)(を?(確定|完了)|する)|支払う|決済する/,
  /提交订单|提交訂單|确认订单|確認訂單|立即购买|立即購買|付款(?!方式)|立即支付/,
  /(결제|주문|구매)\s*하기/,
];

/** Use the same accessible name check for model decisions, replay and one-page checkout. */
export function isOrderControl(name: string): boolean {
  const label = name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
  return orderLabels.some((pattern) => pattern.test(label));
}

export const roleOf = (action: Action) =>
  action.kind === 'activate'
    ? action.role
    : ({ choose: 'radio', check: 'checkbox', fill: 'textbox', select: 'combobox' } as const)[
        action.kind
      ];

/** The single place where an action becomes key presses. */
export async function perform(keyboard: Keyboard, action: Action) {
  if (isOrderControl(action.name)) throw new Error(`Refused to press "${action.name}".`);
  if (action.kind === 'activate') await activate(keyboard, action.role, action.name);
  else if (action.kind === 'choose') await chooseRadio(keyboard, action.name);
  else if (action.kind === 'check') await tickCheckbox(keyboard, action.name);
  else if (action.kind === 'select') {
    await selectOption(keyboard, action.name, TEST_DATA[action.value]);
  } else await fillIn(keyboard, action.name, TEST_DATA[action.value]);
}
