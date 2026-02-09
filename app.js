let tasks = []; // The list of all tasks
let currentView = "list"; // Current active tab ('list', 'board', 'timer', 'analytics')
let timerInterval = null; // The timer's "heartbeat"
let timeLeft = 25 * 60; // Time remaining in seconds (default 25m)
let initialTime = 25 * 60; // Starting time (to calculate progress ring)
let focusedTaskId = null; // The task we are currently focusing on
let currentChart = null; // The chart instance for analytics
let priorityChart = null;
let reminderTimeouts = {};
let sessionHistory = [];
let pomodoroSettings = {
  focus: 25,
  shortBreak: 5,
  longBreak: 15,
  longBreakEvery: 4,
  autoStart: false,
};
let pomodoroState = { mode: "focus", sessionCount: 0 };
let activeSessionStartedAt = null;
let lastRenderedListIds = [];

// 2. DOM ELEMENTS (References to HTML tags)
const taskForm = document.getElementById("taskForm");
const tasksContainer = document.getElementById("tasks"); // List View
const subtaskList = document.getElementById("subtaskList"); // Subtask inputs
const viewButtons = document.querySelectorAll(".nav-btn[data-view]"); // Sidebar buttons (Excluding theme btn)
const viewSections = document.querySelectorAll(".view-section"); // The page sections

// 3. STARTUP (What happens when the page loads)
document.addEventListener("DOMContentLoaded", () => {
  loadTasks(); // Load saved tasks from browser storage
  loadPomodoroSettings();
  loadSessionHistory();
  setupEventListeners(); // Activate buttons and forms
  setupTheme(); // Apply Dark/Light mode
  renderApp(); // Draw the UI
  scheduleReminders();
});

// 4. CORE FUNCTIONS (The Logic)

function loadTasks() {
  // Get data from LocalStorage
  const data = localStorage.getItem("taskmate_data");
  if (data) {
    tasks = JSON.parse(data); // Convert String back to Array
  }
  tasks = tasks.map((t, i) => normalizeTask(t, i));
}

function saveTasks() {
  // Save data to LocalStorage
  localStorage.setItem("taskmate_data", JSON.stringify(tasks));
  renderApp(); // Update the UI whenever data changes
  scheduleReminders();
}

function renderApp() {
  // This function acts as the "Traffic Cop", directing updates
  updateSidebarCount();

  // Safety: Ensure correct view is visible
  viewSections.forEach((el) => el.classList.remove("active"));
  const activeSection = document.getElementById(`view-${currentView}`);
  if (activeSection) activeSection.classList.add("active");

  // Update Nav Buttons
  viewButtons.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === currentView);
  });

  // Only render the active view to save performance
  if (currentView === "list") renderListView();
  if (currentView === "board") renderKanbanBoard();
  if (currentView === "timer") {
    updateTimerUI();
    renderSessionHistory();
  }
  if (currentView === "analytics") renderCharts();

  // Refresh icons (Lucide library)
  if (window.lucide) lucide.createIcons();
}

// 5. VIEW SPECIFIC CODE

function normalizeTask(task, index = 0) {
  const normalized = { ...task };
  normalized.tags = Array.isArray(task.tags)
    ? task.tags
    : parseTags(task.tags || "");
  normalized.subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
  normalized.status = task.status || "todo";
  normalized.createdAt = task.createdAt || new Date().toISOString();
  normalized.order = Number.isFinite(task.order) ? task.order : index;
  normalized.recurrence = task.recurrence || { freq: "none", interval: 1 };
  normalized.remindAt = task.remindAt || "";
  normalized.completedAt = task.completedAt || "";
  return normalized;
}

function parseTags(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  return value
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
}

function formatTagList(tags) {
  return tags.map((tag) => `<span class="chip tag">#${tag}</span>`).join("");
}

function isDueSoon(dueDate) {
  if (!dueDate) return false;
  const now = new Date();
  const due = new Date(dueDate);
  const diffMs = due - now;
  const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
  return diffMs >= 0 && diffMs <= threeDaysMs;
}

function getPriorityWeight(priority) {
  if (priority === "high") return 3;
  if (priority === "medium") return 2;
  return 1;
}

function sortTasks(list, sortBy) {
  const tasksCopy = [...list];
  if (sortBy === "manual") {
    return tasksCopy.sort((a, b) => (a.order || 0) - (b.order || 0));
  }
  if (sortBy === "createdAsc") {
    return tasksCopy.sort(
      (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
    );
  }
  if (sortBy === "createdDesc") {
    return tasksCopy.sort(
      (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
    );
  }
  if (sortBy === "dueAsc") {
    return tasksCopy.sort((a, b) => {
      if (!a.dueDate && !b.dueDate) return 0;
      if (!a.dueDate) return 1;
      if (!b.dueDate) return -1;
      return new Date(a.dueDate) - new Date(b.dueDate);
    });
  }
  if (sortBy === "priorityHigh") {
    return tasksCopy.sort(
      (a, b) => getPriorityWeight(b.priority) - getPriorityWeight(a.priority)
    );
  }
  return tasksCopy;
}

function getNextOrderTop() {
  if (!tasks.length) return 0;
  const minOrder = Math.min(...tasks.map((t) => t.order || 0));
  return minOrder - 1;
}

function buildNextRecurringTask(task) {
  if (!task.recurrence || task.recurrence.freq === "none") return null;
  const interval = Number(task.recurrence.interval) || 1;
  const baseDate = task.dueDate ? new Date(task.dueDate) : new Date();
  const next = new Date(baseDate);
  if (task.recurrence.freq === "daily") {
    next.setDate(next.getDate() + interval);
  } else if (task.recurrence.freq === "weekly") {
    next.setDate(next.getDate() + interval * 7);
  } else if (task.recurrence.freq === "monthly") {
    next.setMonth(next.getMonth() + interval);
  }

  return normalizeTask({
    ...task,
    id: Date.now().toString(),
    status: "todo",
    dueDate: task.dueDate ? next.toISOString().slice(0, 10) : "",
    createdAt: new Date().toISOString(),
    completedAt: "",
    remindAt: "",
    order: getNextOrderTop(),
    subtasks: (task.subtasks || []).map((s) => ({ ...s, done: false })),
  });
}

function recordCompletion(task) {
  task.completedAt = new Date().toISOString();
  if (task.recurrence && task.recurrence.freq !== "none") {
    const nextTask = buildNextRecurringTask(task);
    if (nextTask) tasks.unshift(nextTask);
  }
}

function scheduleReminders() {
  Object.values(reminderTimeouts).forEach((id) => clearTimeout(id));
  reminderTimeouts = {};

  tasks.forEach((task) => {
    if (!task.remindAt || task.status === "done") return;
    const remindTime = new Date(task.remindAt).getTime();
    const now = Date.now();
    if (remindTime <= now) return;

    reminderTimeouts[task.id] = setTimeout(() => {
      if ("Notification" in window && Notification.permission === "granted") {
        new Notification("TaskMate Reminder", {
          body: task.title,
        });
      } else {
        alert(`Reminder: ${task.title}`);
      }
    }, remindTime - now);
  });
}

function loadPomodoroSettings() {
  const saved = localStorage.getItem("taskmate_pomodoro");
  if (saved) {
    pomodoroSettings = { ...pomodoroSettings, ...JSON.parse(saved) };
  }
  initialTime = pomodoroSettings.focus * 60;
  timeLeft = initialTime;
  applyPomodoroSettingsToUI();
}

function savePomodoroSettings() {
  localStorage.setItem("taskmate_pomodoro", JSON.stringify(pomodoroSettings));
  initialTime = pomodoroSettings.focus * 60;
  if (pomodoroState.mode === "focus") {
    timeLeft = initialTime;
    updateTimerUI();
  }
}

function applyPomodoroSettingsToUI() {
  const focus = document.getElementById("focusMins");
  const shortBreak = document.getElementById("shortBreakMins");
  const longBreak = document.getElementById("longBreakMins");
  const longEvery = document.getElementById("longBreakEvery");
  const autoStart = document.getElementById("autoStartNext");
  if (!focus) return;
  focus.value = pomodoroSettings.focus;
  shortBreak.value = pomodoroSettings.shortBreak;
  longBreak.value = pomodoroSettings.longBreak;
  longEvery.value = pomodoroSettings.longBreakEvery;
  autoStart.value = String(pomodoroSettings.autoStart);
}

function loadSessionHistory() {
  const saved = localStorage.getItem("taskmate_sessions");
  if (saved) sessionHistory = JSON.parse(saved);
}

function saveSessionHistory() {
  localStorage.setItem("taskmate_sessions", JSON.stringify(sessionHistory));
  renderSessionHistory();
}

function renderSessionHistory() {
  const container = document.getElementById("sessionHistory");
  if (!container) return;
  if (!sessionHistory.length) {
    container.innerHTML = `<div class="history-item">No sessions yet.</div>`;
    return;
  }
  const recent = sessionHistory.slice(-8).reverse();
  container.innerHTML = recent
    .map((s) => {
      const time = new Date(s.endedAt).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });
      return `<div class="history-item"><span>${s.mode}</span><span>${time}</span></div>`;
    })
    .join("");
}

// --- LIST VIEW ---
function renderListView() {
  tasksContainer.innerHTML = ""; // Clear list

  // 1. Filter tasks (Search & Dropdowns)
  const searchTerm = document.getElementById("search").value.toLowerCase();
  const tagFilter = document
    .getElementById("filterTags")
    .value.toLowerCase()
    .trim();
  const filterStatus = document.getElementById("filterStatus").value;
  const sortBy = document.getElementById("sortBy").value;

  const filteredTasks = tasks.filter((task) => {
    const matchesSearch =
      task.title.toLowerCase().includes(searchTerm) ||
      (task.notes || "").toLowerCase().includes(searchTerm) ||
      (task.tags || []).some((tag) =>
        tag.toLowerCase().includes(searchTerm)
      );
    const matchesFilter =
      filterStatus === "all" ||
      (filterStatus === "active" && task.status !== "done") ||
      (filterStatus === "completed" && task.status === "done") ||
      (filterStatus === "due" &&
        task.status !== "done" &&
        isDueSoon(task.dueDate));
    const matchesTag =
      !tagFilter ||
      (task.tags || []).some((tag) => tag.toLowerCase().includes(tagFilter));
    return matchesSearch && matchesFilter && matchesTag;
  });

  const sortedTasks = sortTasks(filteredTasks, sortBy);
  lastRenderedListIds = sortedTasks.map((t) => t.id);

  if (filteredTasks.length === 0) {
    tasksContainer.innerHTML = `<div style="text-align:center; padding: 2rem; opacity: 0.6;">No tasks found.</div>`;
    return;
  }

  // 2. Create HTML for each task
  sortedTasks.forEach((task) => {
    const taskElement = createTaskElement(task);
    tasksContainer.appendChild(taskElement);
  });
}

function createTaskElement(task) {
  const div = document.createElement("div");
  div.className = `task ${task.status === "done" ? "completed" : ""}`;
  div.draggable = true;
  div.dataset.id = task.id;

  // Calculate Progress (e.g., "2/4 steps")
  const totalSteps = task.subtasks ? task.subtasks.length : 0;
  const doneSteps = task.subtasks
    ? task.subtasks.filter((s) => s.done).length
    : 0;
  const progressPercent = totalSteps > 0 ? (doneSteps / totalSteps) * 100 : 0;
  const allDone = totalSteps > 0 && doneSteps === totalSteps;
  const dueLabel = task.dueDate
    ? `Due ${new Date(task.dueDate).toLocaleDateString()}`
    : "";
  const tagsMarkup = task.tags && task.tags.length ? formatTagList(task.tags) : "";

  div.innerHTML = `
        <div class="drag-handle">⋮⋮</div>
        <div style="flex:1">
            <div class="title">${task.title}</div>
            <div class="meta">${task.notes || ""}</div>
            <div class="due">${dueLabel}</div>
            <div class="task-meta">${tagsMarkup}</div>
            
            ${
              totalSteps > 0
                ? `
            <div class="subtask-progress">
                <div class="progress-track">
                    <div class="progress-bar" style="width: ${progressPercent}%"></div>
                </div>
                <small>${doneSteps}/${totalSteps} steps</small>
            </div>`
                : ""
            }

            ${
              totalSteps > 0
                ? `<div class="subtasks">
                  ${task.subtasks
                    .map(
                      (s, i) => `
                      <label>
                        <input type="checkbox" ${
                          s.done ? "checked" : ""
                        } onchange="toggleSubtask('${task.id}', ${i})">
                        <span>${s.text}</span>
                      </label>
                    `
                    )
                    .join("")}
                </div>`
                : ""
            }

            <div class="task-actions">
                <span class="chip">${task.priority}</span>
                ${
                  totalSteps > 0
                    ? `<button class="btn ghost sm" onclick="toggleAllSubtasks('${task.id}')">${
                        allDone ? "Reset Steps" : "Complete Steps"
                      }</button>`
                    : ""
                }
                <button class="btn ghost sm" onclick="fillEditForm('${task.id}')">Edit</button>
                <button class="btn ghost sm" onclick="deleteTask('${task.id}')">Delete</button>
            </div>
        </div>
        <input type="checkbox" ${task.status === "done" ? "checked" : ""} 
               onchange="toggleTaskStatus('${task.id}')">
    `;
  attachListDragEvents(div);
  return div;
}

function attachListDragEvents(element) {
  element.addEventListener("dragstart", (e) => {
    element.classList.add("dragging");
    e.dataTransfer.setData("text/plain", element.dataset.id);
  });
  element.addEventListener("dragend", () => {
    element.classList.remove("dragging");
  });
  element.addEventListener("dragover", (e) => {
    e.preventDefault();
  });
  element.addEventListener("drop", (e) => {
    e.preventDefault();
    const sourceId = e.dataTransfer.getData("text/plain");
    const targetId = element.dataset.id;
    if (sourceId && targetId && sourceId !== targetId) {
      reorderListByDrag(sourceId, targetId);
    }
  });
}

function reorderListByDrag(sourceId, targetId) {
  const currentOrder = [...lastRenderedListIds];
  const sourceIndex = currentOrder.indexOf(sourceId);
  const targetIndex = currentOrder.indexOf(targetId);
  if (sourceIndex === -1 || targetIndex === -1) return;

  currentOrder.splice(sourceIndex, 1);
  currentOrder.splice(targetIndex, 0, sourceId);

  currentOrder.forEach((id, index) => {
    const task = tasks.find((t) => t.id === id);
    if (task) task.order = index;
  });

  const sortBy = document.getElementById("sortBy");
  if (sortBy) sortBy.value = "manual";
  saveTasks();
}

// --- KANBAN BOARD ---
function renderKanbanBoard() {
  // Columns
  const columns = {
    todo: document.querySelector("#col-todo .kanban-list"),
    doing: document.querySelector("#col-doing .kanban-list"),
    done: document.querySelector("#col-done .kanban-list"),
  };

  // Clear columns
  Object.values(columns).forEach((col) => (col.innerHTML = ""));

  // Distribute tasks to columns
  tasks.forEach((task) => {
    const card = document.createElement("div");
    card.className = "task";
    card.draggable = true; // Make it draggable
    card.innerHTML = `<div class="title">${task.title}</div> <small>${task.priority}</small>`;

    // Drag Events (Simple Version)
    card.addEventListener("dragstart", (e) => {
      e.dataTransfer.setData("text/plain", task.id);
      card.classList.add("dragging");
    });
    card.addEventListener("dragend", () => card.classList.remove("dragging"));

    if (columns[task.status]) {
      columns[task.status].appendChild(card);
    }
  });

  // Setup Drop Zones
  Object.values(columns).forEach((col) => {
    col.addEventListener("dragover", (e) => {
      e.preventDefault(); // Allow dropping
      col.classList.add("drag-over");
    });
    col.addEventListener("dragleave", () => col.classList.remove("drag-over"));
    col.addEventListener("drop", (e) => {
      e.preventDefault();
      col.classList.remove("drag-over");
      const taskId = e.dataTransfer.getData("text/plain");
      const newStatus = col.dataset.status; // 'todo', 'doing', or 'done'
      updateTaskStatus(taskId, newStatus);
    });
  });
}

// --- FOCUS TIMER ---
function setupFocusListeners() {
  const select = document.getElementById("timerTaskSelect");
  const changeBtn = document.getElementById("changeTaskBtn");

  // Dropdown Selection
  if (select) {
    select.addEventListener("change", (e) => {
      if (e.target.value) startFocusSession(e.target.value);
    });
  }

  // "Change Task" button
  if (changeBtn) {
    changeBtn.addEventListener("click", () => {
      focusedTaskId = null;
      document.getElementById("timerTaskSelect").parentElement.style.display =
        "block";
      document.getElementById("activeTaskDisplay").style.display = "none";
      document.getElementById("timerTaskSelect").value = "";
    });
  }
}

function refreshFocusDropdown() {
  const select = document.getElementById("timerTaskSelect");
  if (!select) return;

  // Save current selection if any (though usually we are in 'change' mode if seeing this)
  const currentVal = select.value;

  // Clear and Rebuid
  let html = '<option value="">Select a task to focus on...</option>';
  tasks
    .filter((t) => t.status !== "done")
    .forEach((t) => {
      html += `<option value="${t.id}">${t.title}</option>`;
    });
  select.innerHTML = html;

  select.value = currentVal;
}

function startFocusSession(taskId) {
  const task = tasks.find((t) => t.id === taskId);
  if (task) {
    focusedTaskId = taskId;
    document.getElementById("focusTaskTitle").innerText = task.title;

    // UI Swap
    document.getElementById("timerTaskSelect").parentElement.style.display =
      "none";
    document.getElementById("activeTaskDisplay").style.display = "block";
  }
}

function updateTimerUI() {
  // 1. Update Time Text
  const mins = Math.floor(timeLeft / 60);
  const secs = timeLeft % 60;
  document.getElementById("timerDisplay").textContent =
    `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  const modeLabel = document.getElementById("timerModeLabel");
  if (modeLabel) {
    modeLabel.textContent =
      pomodoroState.mode === "focus" ? "FOCUS" : "BREAK";
  }

  // 2. Update Ring Progress
  const circle = document.querySelector(".ring-progress");
  const totalCircumference = 848;
  const progress =
    initialTime > 0 ? (initialTime - timeLeft) / initialTime : 0;
  circle.style.strokeDashoffset = totalCircumference * progress;

  // 3. Always refresh dropdown to show new tasks
  refreshFocusDropdown();
}

function startTimer() {
  if (timerInterval) return;

  if (!activeSessionStartedAt) {
    activeSessionStartedAt = new Date().toISOString();
  }

  // Auto-select first active task if none selected
  if (pomodoroState.mode === "focus" && !focusedTaskId) {
    const first = tasks.find((t) => t.status !== "done");
    if (first) startFocusSession(first.id);
  }

  document.getElementById("timerToggle").innerHTML =
    `<i data-lucide="pause"></i> Pause`;
  if (window.lucide) lucide.createIcons();

  timerInterval = setInterval(() => {
    if (timeLeft > 0) {
      timeLeft--;
      updateTimerUI();
    } else {
      handleTimerComplete();
    }
  }, 1000);
}

function stopTimer(message, promptComplete = true) {
  clearInterval(timerInterval);
  timerInterval = null;
  const label = pomodoroState.mode === "focus" ? "Start Focus" : "Start Break";
  document.getElementById(
    "timerToggle"
  ).innerHTML = `<i data-lucide="play"></i> ${label}`;
  if (window.lucide) lucide.createIcons();

  if (message) {
    // Notification API
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification("TaskMate", { body: message });
    } else {
      alert(message);
    }

    // Ask to complete task
    if (
      promptComplete &&
      focusedTaskId &&
      confirm("Mark focussed task as done?")
    ) {
      updateTaskStatus(focusedTaskId, "done");
    }
  }
}

function handleTimerComplete() {
  const endedAt = new Date().toISOString();
  const duration =
    pomodoroState.mode === "focus"
      ? pomodoroSettings.focus * 60
      : pomodoroState.mode === "shortBreak"
        ? pomodoroSettings.shortBreak * 60
        : pomodoroSettings.longBreak * 60;

  sessionHistory.push({
    mode: pomodoroState.mode,
    duration,
    endedAt,
    taskId: focusedTaskId || "",
  });
  saveSessionHistory();

  if (pomodoroState.mode === "focus") {
    stopTimer("Focus Session Complete! Time for a break.", true);
    pomodoroState.sessionCount += 1;
    const shouldLongBreak =
      pomodoroState.sessionCount % pomodoroSettings.longBreakEvery === 0;
    pomodoroState.mode = shouldLongBreak ? "longBreak" : "shortBreak";
    timeLeft =
      (shouldLongBreak
        ? pomodoroSettings.longBreak
        : pomodoroSettings.shortBreak) * 60;
  } else {
    stopTimer("Break over! Ready to focus?", false);
    pomodoroState.mode = "focus";
    timeLeft = pomodoroSettings.focus * 60;
  }

  initialTime = timeLeft;
  activeSessionStartedAt = null;
  updateTimerUI();

  if (pomodoroSettings.autoStart) {
    startTimer();
  }
}

// 6. EVENT LISTENERS (Interactions)

function setupEventListeners() {
  // 1. Navigation Switching
  viewButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      currentView = btn.dataset.view;
      renderApp();
    });
  });

  // Search / Filter / Sort
  document.getElementById("search").addEventListener("input", renderApp);
  document.getElementById("filterTags").addEventListener("input", renderApp);
  document.getElementById("filterStatus").addEventListener("change", renderApp);
  document.getElementById("sortBy").addEventListener("change", renderApp);

  // Notifications permission
  document.getElementById("notifyPermBtn")?.addEventListener("click", () => {
    if (!("Notification" in window)) {
      alert("Notifications are not supported in this browser.");
      return;
    }
    Notification.requestPermission().then((perm) => {
      if (perm === "granted") {
        alert("Notifications enabled.");
      } else {
        alert("Notifications are disabled.");
      }
    });
  });

  // 2. Add New Task
  taskForm.addEventListener("submit", (e) => {
    e.preventDefault();

    // Get Subtasks
    const subtaskItems = [];
    document.querySelectorAll(".subtask-text").forEach((input) => {
      if (input.value) subtaskItems.push({ text: input.value, done: false });
    });

    const newTask = normalizeTask({
      id: document.getElementById("editingId").value || Date.now().toString(),
      title: document.getElementById("title").value,
      priority: document.getElementById("priority").value,
      notes: document.getElementById("notes").value,
      dueDate: document.getElementById("due").value,
      status: "todo",
      subtasks: subtaskItems,
      createdAt: new Date().toISOString(),
      order: getNextOrderTop(),
      tags: parseTags(document.getElementById("tags").value),
      remindAt: document.getElementById("remindAt").value
        ? new Date(document.getElementById("remindAt").value).toISOString()
        : "",
      recurrence: {
        freq: document.getElementById("repeat").value,
        interval: Number(document.getElementById("repeatInterval").value) || 1,
      },
    });

    // Check if editing or new
    const existingIndex = tasks.findIndex((t) => t.id === newTask.id);
    if (existingIndex >= 0) {
      tasks[existingIndex] = { ...tasks[existingIndex], ...newTask }; // Update existing
    } else {
      tasks.unshift(newTask); // Add new to top
    }

    saveTasks();
    taskForm.reset();
    document.getElementById("subtaskList").innerHTML = ""; // Clear subtasks
    document.getElementById("editingId").value = ""; // Clear edit ID
  });

  // 3. Add Subtask Button
  document.getElementById("addSubtaskBtn").addEventListener("click", () => {
    const div = document.createElement("div");
    div.className = "subtask-row";
    div.innerHTML = `
            <input type="checkbox" disabled>
            <input type="text" class="subtask-text" placeholder="Step...">
            <button type="button" onclick="this.parentElement.remove()">×</button>
        `;
    subtaskList.appendChild(div);
  });

  // 4. Timer Buttons
  document.getElementById("timerToggle").addEventListener("click", () => {
    if (timerInterval) stopTimer();
    else startTimer();
  });

  document.getElementById("timerReset").addEventListener("click", () => {
    stopTimer();
    pomodoroState.mode = "focus";
    timeLeft = pomodoroSettings.focus * 60;
    initialTime = timeLeft;
    updateTimerUI();
  });

  // 5. Timer Presets (15m, 25m, 45m)
  window.setTimer = (mins) => {
    stopTimer();
    pomodoroState.mode = "focus";
    timeLeft = mins * 60;
    initialTime = mins * 60;
    updateTimerUI();
  };

  // 6. Data Export
  document.getElementById("exportBtn")?.addEventListener("click", () => {
    const dataStr =
      "data:text/json;charset=utf-8," +
      encodeURIComponent(JSON.stringify(tasks));
    const downloadAnchor = document.createElement("a");
    downloadAnchor.setAttribute("href", dataStr);
    downloadAnchor.setAttribute("download", "mytasks.json");
    downloadAnchor.click();
  });

  // 6.6 Pomodoro Settings Save
  document.getElementById("savePomodoro")?.addEventListener("click", () => {
    pomodoroSettings = {
      focus: Number(document.getElementById("focusMins").value) || 25,
      shortBreak: Number(document.getElementById("shortBreakMins").value) || 5,
      longBreak: Number(document.getElementById("longBreakMins").value) || 15,
      longBreakEvery:
        Number(document.getElementById("longBreakEvery").value) || 4,
      autoStart: document.getElementById("autoStartNext").value === "true",
    };
    savePomodoroSettings();
  });

  // 6.5. Clear All Tasks
  document.getElementById("clearAllBtn")?.addEventListener("click", () => {
    if (!tasks.length) return;
    if (!confirm("Clear all tasks and reset the list?")) return;

    tasks = [];
    focusedTaskId = null;
    stopTimer();
    timeLeft = initialTime;

    localStorage.removeItem("taskmate_data");
    taskForm.reset();
    document.getElementById("subtaskList").innerHTML = "";
    document.getElementById("editingId").value = "";
    renderApp();
  });

  // 7. Focus Mode Events
  setupFocusListeners();
}

// Helper: Setup Theme Toggle
function setupTheme() {
  const savedTheme = localStorage.getItem("taskmate_theme") || "dark";
  applyTheme(savedTheme);

  document.getElementById("themeBtn").addEventListener("click", () => {
    const currentTheme = document.body.dataset.theme;
    const newTheme = currentTheme === "dark" ? "light" : "dark";
    applyTheme(newTheme);
    localStorage.setItem("taskmate_theme", newTheme);
  });
}

function applyTheme(theme) {
  document.body.dataset.theme = theme;
  const btn = document.getElementById("themeBtn");
  if (btn) {
    const icon = theme === "light" ? "moon" : "sun";
    btn.innerHTML = `<i data-lucide="${icon}"></i> Theme`;
    if (window.lucide) lucide.createIcons();
  }
}

// 7. HELPER FUNCTIONS (Shortcuts)

function updateSidebarCount() {
  document.getElementById("count").textContent = tasks.length;
}

// Global functions (called from HTML onclick)
window.toggleTaskStatus = (id) => {
  const task = tasks.find((t) => t.id === id);
  if (task) {
    const toDone = task.status !== "done";
    task.status = toDone ? "done" : "todo";
    if (toDone) {
      recordCompletion(task);
    } else {
      task.completedAt = "";
    }
    saveTasks();
  }
};

window.deleteTask = (id) => {
  if (confirm("Are you sure?")) {
    tasks = tasks.filter((t) => t.id !== id);
    saveTasks();
  }
};

window.fillEditForm = (id) => {
  const task = tasks.find((t) => t.id === id);
  if (!task) return;

  document.getElementById("title").value = task.title;
  document.getElementById("notes").value = task.notes;
  document.getElementById("priority").value = task.priority;
  document.getElementById("due").value = task.dueDate;
  document.getElementById("tags").value = (task.tags || []).join(", ");
  document.getElementById("remindAt").value = task.remindAt
    ? new Date(task.remindAt).toISOString().slice(0, 16)
    : "";
  document.getElementById("repeat").value = task.recurrence?.freq || "none";
  document.getElementById("repeatInterval").value =
    task.recurrence?.interval || 1;
  document.getElementById("editingId").value = task.id;

  // Switch to List view to see form
  viewButtons[0].click();
};

window.updateTaskStatus = (id, newStatus) => {
  const task = tasks.find((t) => t.id === id);
  if (task) {
    task.status = newStatus;
    if (newStatus === "done") {
      recordCompletion(task);
    } else {
      task.completedAt = "";
    }
    saveTasks();
  }
};

window.toggleSubtask = (taskId, index) => {
  const task = tasks.find((t) => t.id === taskId);
  if (!task || !task.subtasks || !task.subtasks[index]) return;
  task.subtasks[index].done = !task.subtasks[index].done;
  saveTasks();
};

window.toggleAllSubtasks = (taskId) => {
  const task = tasks.find((t) => t.id === taskId);
  if (!task || !task.subtasks || !task.subtasks.length) return;
  const allDone = task.subtasks.every((s) => s.done);
  task.subtasks = task.subtasks.map((s) => ({ ...s, done: !allDone }));
  saveTasks();
};

// Analytics (Weekly Progress Chart)
function renderCharts() {
  const weeklyCtx = document.getElementById("chartWeekly");
  const priorityCtx = document.getElementById("chartPriority");
  if (!window.Chart || !weeklyCtx || !priorityCtx) return;

  // Weekly completion trend (last 7 days)
  const labels = [];
  const counts = Array(7).fill(0);
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    labels.push(d.toLocaleDateString([], { weekday: "short" }));
  }
  tasks.forEach((t) => {
    if (!t.completedAt) return;
    const completed = new Date(t.completedAt);
    const diffDays = Math.floor((Date.now() - completed) / 86400000);
    if (diffDays >= 0 && diffDays < 7) {
      counts[6 - diffDays] += 1;
    }
  });

  if (currentChart) currentChart.destroy();
  currentChart = new Chart(weeklyCtx, {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Completed",
          data: counts,
          borderColor: "#43b39b",
          backgroundColor: "rgba(67, 179, 155, 0.2)",
          tension: 0.3,
          fill: true,
        },
      ],
    },
    options: {
      responsive: true,
      animation: { duration: 300 },
      plugins: { legend: { display: false } },
      scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
    },
  });

  const priorityCounts = { high: 0, medium: 0, low: 0 };
  tasks.forEach((t) => {
    if (priorityCounts[t.priority] !== undefined) {
      priorityCounts[t.priority] += 1;
    }
  });

  if (priorityChart) priorityChart.destroy();
  priorityChart = new Chart(priorityCtx, {
    type: "doughnut",
    data: {
      labels: ["High", "Medium", "Low"],
      datasets: [
        {
          data: [
            priorityCounts.high,
            priorityCounts.medium,
            priorityCounts.low,
          ],
          backgroundColor: ["#f28f7b", "#f4c95d", "#43b39b"],
          borderWidth: 0,
        },
      ],
    },
    options: {
      responsive: true,
      plugins: { legend: { position: "bottom" } },
    },
  });
}
