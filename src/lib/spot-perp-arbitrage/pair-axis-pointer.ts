/**
 * Pair-trade axes use numeric categories so duplicate formatted dates remain
 * distinct and selection/zoom continue to address sample indices.
 */
export function pairAxisPointerLabel(labels: readonly string[]) {
  return ({ value }: { value: number | string }): string => {
    if (value === "") return "";
    const index = Number(value);
    return Number.isInteger(index) ? labels[index] ?? "" : "";
  };
}
