{
  const root = document.documentElement;
  const system = matchMedia("(prefers-color-scheme: dark)");
  let choice;
  try {
    choice = localStorage.getItem("next-theme");
  } catch {}
  root.dataset.choice = choice === "light" || choice === "dark" ? choice : "system";

  function paint() {
    const dark = root.dataset.choice === "dark" || (root.dataset.choice === "system" && system.matches);
    root.dataset.theme = dark ? "dark" : "light";
    document.querySelector('meta[name="color-scheme"]').content = root.dataset.theme;
    document.querySelector('meta[name="theme-color"]').content = dark ? "#171923" : "#fbfbfd";
  }
  paint();
  system.addEventListener("change", paint);
  document.addEventListener("appearance", paint);
}
