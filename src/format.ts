export const $ = (n: number): string => {
  const neg = n < 0;
  return (neg ? "-" : "") + "$" + Math.abs(Math.round(n)).toLocaleString("en-US");
};

export const pf = (n: number): string => (n * 100).toFixed(1) + "%";
