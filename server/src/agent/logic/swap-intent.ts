// A colour can be offered only for the change the packing policy permits. Unrecognized
// requests can still receive the policy explanation without becoming a purchasable option.
const packingWords = new Set((
  'a an the this that my i we you can could would may is it be get have want like please choose pick change ' +
  'swap switch make pack packed select order come in into of for to from with as at on or and if than ' +
  'instead rather only just still one second 2nd top tops turtleneck turtlenecks thermal duo ' +
  'set bundle twin number two 2 colour color colours colors shade shades option options ' +
  'which what available allowed different same price extra charge changing'
).split(' '));

export function requestedSecondTopColours(question: string, colours: readonly string[]): string[] {
  const supplied = new Map(colours.map(colour => [colour.toLowerCase(), colour]));
  const text = question.toLowerCase()
    .replace(/\b(?:can )?(?:the )?first (?:top |one |turtleneck )?(?:still be|stay|remain)s? charcoal\b/g, ' ')
    .replace(/\bone (charcoal|navy) (?:top|turtleneck) for (charcoal|navy) and keep the other charcoal\b/g, 'second top from $1 to $2')
    .replace(/\bwithout (?:changing the (?:rm\s*\d+(?:\.\d+)? )?price|(?:an? )?extra charge)\b/g, ' ')
    .trim();
  if (!/\b(?:second|2nd|number (?:two|2)|one (?:top|turtleneck))\b/.test(text)) return [];
  const tokens: string[] = text.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (tokens.some(token => !supplied.has(token) && !packingWords.has(token))) return [];

  // In both directions of phrasing only the destination is requested.
  const toward = text.match(/\b(?:from\s+)?(\w+)\s+to\s+(\w+)\b/);
  if (toward && supplied.has(toward[1])) {
    const target = supplied.get(toward[2]);
    return target ? [target] : [];
  }
  const replacement = text.match(/\b(\w+)\s+(?:instead of|rather than)\s+(\w+)\b/);
  if (replacement) {
    const target = supplied.get(replacement[1]);
    return target && supplied.has(replacement[2]) ? [target] : [];
  }
  const exchange = text.match(/\b(?:swap|switch|change)\s+(\w+)\s+for\s+(\w+)\b/);
  if (exchange) {
    const target = supplied.get(exchange[2]);
    return target && supplied.has(exchange[1]) ? [target] : [];
  }
  const mentioned = [...supplied].filter(([colour]) => tokens.includes(colour)).map(([, colour]) => colour);
  if (mentioned.length) return mentioned;
  return /\b(?:colou?rs?|shades?)\b/.test(text) ? [...colours] : [];
}
