export function staffLabel(name: string) {
  switch (name.trim().toLowerCase()) {
    case "thejas":
    case "tejas":
      return "Tejas";
    case "yasmeen":
    case "yasmin":
      return "Yasmin";
    default:
      return name;
  }
}

const day = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export const indiaDate = (date: Date) => day.format(date);
