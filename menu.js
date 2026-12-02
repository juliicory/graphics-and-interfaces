// Burger menu: links to each week's own page.
// On index.html (no burger), the same links are rendered as a plain list.
(function () {
    const WEEKS = [
        { label: "Week 1", href: "week-1.html" },
        { label: "Week 2", href: "week-2.html" },
        { label: "Week 6", href: "week-6.html" },
        { label: "Week 8", href: "week-8/week-8.html" }
    ];

    // Resolve links against this script's location so they work from subfolders.
    const base = document.currentScript.src;

    const toggle = document.getElementById("menu-toggle");
    const list = document.getElementById("week-list") || document.getElementById("week-index");

    WEEKS.forEach((week) => {
        const li = document.createElement("li");
        const a = document.createElement("a");
        a.className = "week-option";
        a.href = new URL(week.href, base).href;
        a.textContent = week.label;
        if (new URL(a.href).pathname === location.pathname) a.classList.add("active");
        li.appendChild(a);
        list.appendChild(li);
    });

    if (!toggle) return;

    function openMenu() {
        list.hidden = false;
        toggle.setAttribute("aria-expanded", "true");
    }

    function closeMenu() {
        list.hidden = true;
        toggle.setAttribute("aria-expanded", "false");
    }

    toggle.addEventListener("click", (e) => {
        e.stopPropagation();
        if (list.hidden) openMenu();
        else closeMenu();
    });

    document.addEventListener("click", (e) => {
        if (!list.hidden && e.target !== toggle && !list.contains(e.target)) {
            closeMenu();
        }
    });
})();
