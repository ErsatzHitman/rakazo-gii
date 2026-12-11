/** The interface the scripted bot shows for "ui demo", and the update it makes once it is booked. */
const rootChildren = ["city", "nights", "late", "pace", "budget", "total", "chart", "table", "go"];

const root = { id: "root", type: "Column", gap: "md", children: rootChildren };

export const TRIP_PLANNER_SURFACE = {
  title: "Trip planner",
  root: "root",
  data: { trip: { city: "lisbon", nights: 3, late: false, pace: "relaxed", budget: 120 } },
  components: [
    root,
    {
      id: "city",
      type: "Select",
      bind: "/trip/city",
      label: "City",
      required: true,
      options: [
        { value: "lisbon", label: "Lisbon" },
        { value: "porto", label: "Porto" },
      ],
    },
    { id: "nights", type: "NumberField", bind: "/trip/nights", label: "Nights", min: 1, max: 14 },
    { id: "late", type: "Toggle", bind: "/trip/late", label: "Late checkout" },
    {
      id: "pace",
      type: "Choice",
      bind: "/trip/pace",
      label: "Pace",
      options: [
        { value: "relaxed", label: "Relaxed" },
        { value: "packed", label: "Packed" },
      ],
    },
    {
      id: "budget",
      type: "Slider",
      bind: "/trip/budget",
      label: "Nightly budget",
      min: 50,
      max: 300,
      step: 10,
    },
    {
      id: "total",
      type: "Text",
      style: "heading",
      text: {
        $format: {
          value: {
            $add: [
              { $mul: [{ $path: "/trip/nights" }, { $path: "/trip/budget" }] },
              { $if: [{ $path: "/trip/late" }, 20, 0] },
            ],
          },
          as: "currency",
          currency: "EUR",
          digits: 0,
        },
      },
    },
    {
      id: "chart",
      type: "Chart",
      chart: "bar",
      title: "Typical nightly rate",
      unit: "EUR",
      labels: ["Lisbon", "Porto"],
      series: [{ label: "Rate", values: [120, 95] }],
    },
    {
      id: "table",
      type: "Table",
      columns: [
        { key: "city", label: "City" },
        { key: "rate", label: "Rate", align: "end", format: { as: "currency", currency: "EUR" } },
      ],
      rows: [
        { city: "Lisbon", rate: 120 },
        { city: "Porto", rate: 95 },
      ],
    },
    { id: "go", type: "Button", label: "Book", action: "book" },
  ],
  actions: { book: { type: "submit" } },
};

/** What the bot changes in the interface when the person books it: a confirmation, and no second booking. */
export function bookedUiUpdate(messageId: string) {
  return {
    messageId,
    components: [
      { ...root, children: [...rootChildren.slice(0, -1), "confirmed", "go"] },
      {
        id: "confirmed",
        type: "Text",
        text: { $concat: ["Booked ", { $path: "/trip/nights" }, " nights."] },
      },
      { id: "go", type: "Button", label: "Book", action: "book", disabled: true },
    ],
  };
}
