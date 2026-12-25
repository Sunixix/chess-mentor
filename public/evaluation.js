export function scoreText(line) {
  if (line.unit === "mate")
    return (line.whiteScore < 0 ? "−" : "") + "#" + Math.abs(line.whiteScore);
  return (line.whiteScore > 0 ? "+" : "") + (line.whiteScore / 100).toFixed(2);
}

export function review(previous, current, last, turn) {
  const best = previous.moves[0];
  if (best === last) return { text: "Лучший ход", level: "good" };
  const side = turn === "b" ? 1 : -1;
  const before = previous.whiteScore * side;
  const after = current.whiteScore * side;
  const suggestion = " · Лучше " + best;
  if (
    previous.unit === "mate" &&
    before > 0 &&
    !(current.unit === "mate" && after > 0)
  )
    return { text: "Упущен мат" + suggestion, level: "bad" };
  if (
    current.unit === "mate" &&
    after < 0 &&
    !(previous.unit === "mate" && before < 0)
  )
    return { text: "Допущен мат" + suggestion, level: "bad" };
  if (current.unit === "mate" || previous.unit === "mate")
    return { text: "Выбор движка · " + best, level: "neutral" };
  const loss = Math.max(0, before - after);
  if (!loss)
    return { text: "Хороший ход · Выбор движка " + best, level: "good" };
  const [label, level] =
    loss >= 200
      ? ["Зевок", "bad"]
      : loss >= 100
        ? ["Ошибка", "bad"]
        : loss >= 50
          ? ["Неточность", "warn"]
          : ["Хороший ход", "good"];
  return { text: label + " · −" + (loss / 100).toFixed(2) + suggestion, level };
}
