"use strict";

// ---------- Calculations ----------
// `flows` is an array where the index is the year; flows[0] is the investment, negative.

function discountFlows(flows, rate) {
  return flows.map((flow, year) => flow / (1 + rate) ** year);
}

function npv(flows, rate) {
  return discountFlows(flows, rate).reduce((sum, value) => sum + value, 0);
}

// Returns every IRR found, as decimals. Cash flows that change sign more than
// once can have several, and flows that never change sign have none.
function findIrrs(flows) {
  // Zeros at either end do not affect the solution.
  const first = flows.findIndex((flow) => flow !== 0);
  if (first === -1) return [];
  const last = flows.findLastIndex((flow) => flow !== 0);
  const trimmed = flows.slice(first, last + 1);
  const n = trimmed.length - 1;

  // NPV as a function of x = ln(1 + rate). For negative x it is scaled by
  // e^(nx), which keeps its sign but stops the terms from overflowing.
  const value = (x) =>
    trimmed.reduce((sum, flow, t) => sum + flow * Math.exp(x < 0 ? x * (n - t) : -x * t), 0);

  // Scan rates from about -99.9% to 120,000,000% and bisect each sign change.
  const STEP = 0.01;
  const roots = [];
  let previous = value(-700 * STEP);
  for (let i = -699; i <= 1400; i++) {
    const current = value(i * STEP);
    if (current === 0) {
      roots.push(i * STEP);
    } else if (previous * current < 0) {
      let low = (i - 1) * STEP;
      let high = i * STEP;
      for (let k = 0; k < 60; k++) {
        const middle = (low + high) / 2;
        if (Math.sign(value(middle)) === Math.sign(previous)) low = middle;
        else high = middle;
      }
      roots.push((low + high) / 2);
    }
    previous = current;
  }
  return roots.map(Math.expm1);
}

// Years until the running total first reaches zero, or null if it never does.
function paybackYears(flows) {
  let total = flows[0];
  // Allow for floating-point error when a flow recovers the balance exactly.
  const tolerance = Math.abs(flows[0]) * 1e-12;
  for (let year = 1; year < flows.length; year++) {
    if (total + flows[year] >= -tolerance) {
      return year - 1 + Math.min(1, -total / flows[year]);
    }
    total += flows[year];
  }
  return null;
}

// ---------- Page ----------

const byId = (id) => document.getElementById(id);
const investmentInput = byId("investment");
const rateInput = byId("rate");
const rows = byId("cash-flows");

const numberFormat = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: "negative", // avoids showing "-0.00"
});

const formatPercent = (rate) => `${numberFormat.format(rate * 100)}%`;
const formatYears = (years) =>
  years === null ? "Not recovered" : `${numberFormat.format(years)} years`;

function formatIrrs(irrs) {
  if (irrs.length === 0) return "No IRR";
  if (irrs.length === 1) return formatPercent(irrs[0]);
  return `Multiple: ${irrs.map(formatPercent).join("; ")}`;
}

function addYear(amount = "") {
  const row = rows.insertRow();
  const heading = document.createElement("th");
  heading.scope = "row";

  const input = document.createElement("input");
  input.type = "number";
  input.step = "any";
  input.value = amount;

  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "Remove";
  remove.addEventListener("click", () => {
    const neighbour = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    neighbour.querySelector("input").focus();
    update();
  });

  row.append(heading);
  row.insertCell().append(input);
  row.insertCell().append(remove);
  return input;
}

function renumberYears() {
  [...rows.rows].forEach((row, index) => {
    const year = index + 1;
    row.querySelector("th").textContent = year;
    row.querySelector("input").setAttribute("aria-label", `Cash flow for year ${year}`);
    const remove = row.querySelector("button");
    remove.setAttribute("aria-label", `Remove year ${year}`);
    remove.disabled = rows.rows.length === 1;
  });
}

// ---------- Chart ----------

const chart = byId("chart");
let chartValues = null; // discounted cash flows by year, or null when inputs are invalid

const axisFormat = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 4 });
const compactFormat = new Intl.NumberFormat(undefined, {
  notation: "compact",
  maximumSignificantDigits: 4,
});

function runningTotals(values) {
  let total = 0;
  return values.map((value) => (total += value));
}

// Evenly spaced round numbers that cover min to max.
function axisTicks(min, max) {
  const rough = (max - min) / 5;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].find((m) => m * power >= rough) * power;
  const ticks = [];
  for (let i = Math.floor(min / step); i <= Math.ceil(max / step); i++) ticks.push(i * step);
  return ticks;
}

function svgElement(parent, name, attributes, text) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  if (text !== undefined) element.textContent = text;
  parent.append(element);
  return element;
}

// A bar from the zero line to `end`, rounded only at the far end.
function barPath(x, width, zero, end) {
  const direction = end < zero ? 1 : -1; // 1 when the bar points up
  const radius = Math.min(4, width / 2, Math.abs(zero - end));
  const shoulder = end + direction * radius;
  return `M${x},${zero} V${shoulder} Q${x},${end} ${x + radius},${end}
    H${x + width - radius} Q${x + width},${end} ${x + width},${shoulder} V${zero} Z`;
}

function drawChart() {
  chart.replaceChildren();
  byId("chart-rows").replaceChildren();
  if (!chartValues || !chartValues.every(Number.isFinite)) {
    chart.textContent = chartValues
      ? "These values are too large to chart."
      : "The chart appears when all inputs are valid.";
    return;
  }

  const totals = runningTotals(chartValues);
  chartValues.forEach((value, year) => {
    const row = byId("chart-rows").insertRow();
    const heading = document.createElement("th");
    heading.scope = "row";
    heading.textContent = year;
    row.append(heading);
    row.insertCell().textContent = numberFormat.format(value);
    row.insertCell().textContent = numberFormat.format(totals[year]);
  });

  const ticks = axisTicks(
    Math.min(0, ...chartValues, ...totals),
    Math.max(0, ...chartValues, ...totals),
  );
  const bottomTick = ticks[0];
  const topTick = ticks[ticks.length - 1];
  const large = Math.max(-bottomTick, topTick) >= 10000;
  const format = (value) => (large ? compactFormat : axisFormat).format(value);

  // Side margins are sized to fit their labels, at roughly 7.5px a character.
  const finalTotal = totals[totals.length - 1];
  const endLabel = (Math.abs(finalTotal) < 1e6 ? axisFormat : compactFormat).format(finalTotal);
  const margin = {
    top: 10,
    right: endLabel.length * 7.5 + 12,
    bottom: 40,
    left: Math.max(...ticks.map((tick) => format(tick).length)) * 7.5 + 10,
  };
  const width = chart.clientWidth;
  const height = chart.clientHeight;
  const plotRight = width - margin.right;
  const plotBottom = height - margin.bottom;
  const band = (plotRight - margin.left) / chartValues.length;
  const x = (year) => margin.left + band * (year + 0.5);
  const y = (value) =>
    margin.top + ((topTick - value) / (topTick - bottomTick)) * (plotBottom - margin.top);

  const svg = svgElement(chart, "svg", {
    width,
    height,
    tabindex: 0,
    role: "img",
    "aria-label":
      `Bars show discounted cash flow for years 0 to ${totals.length - 1}. ` +
      `A line shows the running total, ending at ${endLabel}. ` +
      "Use the left and right arrow keys to read each year.",
  });

  for (const tick of ticks) {
    svgElement(svg, "line", {
      class: tick === 0 ? "zero" : "grid",
      x1: margin.left, x2: plotRight, y1: y(tick), y2: y(tick),
    });
    svgElement(svg, "text", {
      x: margin.left - 8, y: y(tick), dy: "0.35em", "text-anchor": "end",
    }, format(tick));
  }

  const highlight = svgElement(svg, "rect", {
    class: "highlight", y: margin.top, width: band, height: plotBottom - margin.top,
    visibility: "hidden",
  });

  const barWidth = Math.min(24, band * 0.7);
  const labelEvery = Math.ceil(28 / band); // skip year labels when crowded
  chartValues.forEach((value, year) => {
    if (value !== 0) {
      svgElement(svg, "path", {
        class: "bar", d: barPath(x(year) - barWidth / 2, barWidth, y(0), y(value)),
      });
    }
    if (year % labelEvery === 0) {
      svgElement(svg, "text", {
        x: x(year), y: plotBottom + 16, "text-anchor": "middle",
      }, year);
    }
  });
  svgElement(svg, "text", {
    x: (margin.left + plotRight) / 2, y: height - 4, "text-anchor": "middle",
  }, "Year");

  svgElement(svg, "polyline", {
    class: "line", points: totals.map((total, year) => `${x(year)},${y(total)}`).join(" "),
  });
  totals.forEach((total, year) => {
    if (band >= 16 || year === totals.length - 1) {
      svgElement(svg, "circle", { class: "dot", cx: x(year), cy: y(total), r: 5 });
    }
  });
  svgElement(svg, "text", {
    class: "end-label", x: x(totals.length - 1) + Math.max(barWidth / 2, 6) + 6, y: y(finalTotal), dy: "0.35em",
  }, endLabel);

  // Hover and keyboard readout for one year at a time.
  const tooltip = document.createElement("div");
  tooltip.className = "tooltip";
  tooltip.setAttribute("role", "status");
  tooltip.hidden = true;
  chart.append(tooltip);
  let selected = 0;

  function select(year) {
    selected = Math.max(0, Math.min(totals.length - 1, year));
    highlight.setAttribute("x", x(selected) - band / 2);
    highlight.setAttribute("visibility", "visible");

    tooltip.replaceChildren(`Year ${selected}`);
    for (const [key, value, name] of [
      ["key-bar", chartValues[selected], "discounted"],
      ["key-line", totals[selected], "cumulative"],
    ]) {
      const line = document.createElement("div");
      const swatch = document.createElement("span");
      swatch.className = `key ${key}`;
      const amount = document.createElement("strong");
      amount.textContent = numberFormat.format(value);
      line.append(swatch, amount, ` ${name}`);
      tooltip.append(line);
    }
    tooltip.hidden = false;

    // Sit beside the year, on whichever side has more room.
    const size = tooltip.offsetWidth;
    const left = x(selected) < width / 2
      ? x(selected) + band / 2 + 8
      : x(selected) - band / 2 - 8 - size;
    tooltip.style.left = `${Math.max(0, Math.min(width - size, left))}px`;
  }

  function clearSelection() {
    highlight.setAttribute("visibility", "hidden");
    tooltip.hidden = true;
  }

  const selectFromPointer = (event) => {
    const offset = event.clientX - svg.getBoundingClientRect().left;
    select(Math.floor((offset - margin.left) / band));
  };
  svg.addEventListener("pointermove", selectFromPointer);
  svg.addEventListener("pointerdown", selectFromPointer);
  svg.addEventListener("pointerleave", clearSelection);
  svg.addEventListener("focus", () => {
    if (svg.matches(":focus-visible")) select(selected);
  });
  svg.addEventListener("blur", clearSelection);
  svg.addEventListener("keydown", (event) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (move) {
      event.preventDefault();
      select(selected + move);
    }
  });
}

// ---------- Updating ----------

// Marks each bad input and returns the first problem, or "" if there is none.
function validate(flowInputs) {
  const checks = [
    [investmentInput, (v) => v > 0, "Enter an initial investment greater than 0."],
    [rateInput, (v) => v > -100, "Enter a discount rate greater than -100%."],
    ...flowInputs.map((input, i) => [
      input,
      Number.isFinite,
      `Enter a cash flow for year ${i + 1}, or remove that year.`,
    ]),
  ];
  let message = "";
  for (const [input, isValid, problem] of checks) {
    const valid = isValid(input.valueAsNumber); // NaN when blank
    input.setAttribute("aria-invalid", String(!valid));
    if (!valid && !message) message = problem;
  }
  return message;
}

function update() {
  renumberYears();
  const flowInputs = [...rows.querySelectorAll("input")];
  const message = validate(flowInputs);
  byId("error").textContent = message;

  if (message) {
    for (const id of ["npv", "irr", "payback", "discounted-payback"]) {
      byId(id).textContent = "–";
    }
    chartValues = null;
    drawChart();
    return;
  }

  const rate = rateInput.valueAsNumber / 100;
  const flows = [-investmentInput.valueAsNumber, ...flowInputs.map((i) => i.valueAsNumber)];

  const discounted = discountFlows(flows, rate);

  byId("npv").textContent = numberFormat.format(npv(flows, rate));
  byId("irr").textContent = formatIrrs(findIrrs(flows));
  byId("payback").textContent = formatYears(paybackYears(flows));
  byId("discounted-payback").textContent = formatYears(paybackYears(discounted));

  chartValues = discounted;
  drawChart();
}

byId("add-year").addEventListener("click", () => {
  const input = addYear();
  update();
  input.focus();
});
document.addEventListener("input", update);

[3000, 3500, 4000, 4500].forEach((amount) => addYear(amount));
update();

// Redraw at the new size when the panel changes width.
let drawnWidth = chart.clientWidth;
new ResizeObserver(() => {
  if (chart.clientWidth === drawnWidth) return;
  drawnWidth = chart.clientWidth;
  drawChart();
}).observe(chart);
