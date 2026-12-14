// A distinct type keeps numbers separate from user strings/maps. A decimal
// coefficient and exponent avoid both IEEE-754 rounding and expanding 1e999999.
class ExactDecimal {
  constructor(readonly coefficient: string, readonly exponent: bigint) {}
}

export function exactNumber(source: string): ExactDecimal | undefined {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/u.exec(source.replace(/_/gu, ""));
  if (!match || !(match[2] || match[3])) return undefined;
  const fraction = match[3] ?? "";
  const digits = `${match[2]}${fraction}`.replace(/^0+/u, "");
  if (!digits) return new ExactDecimal(match[1] === "-" ? "-0" : "0", 0n);
  const coefficient = digits.replace(/0+$/u, "");
  const exponent = BigInt(match[4] ?? "0") - BigInt(fraction.length) + BigInt(digits.length - coefficient.length);
  return new ExactDecimal(`${match[1] === "-" ? "-" : ""}${coefficient}`, exponent);
}
