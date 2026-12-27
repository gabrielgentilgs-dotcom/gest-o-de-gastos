const zeroStartMarker = "budget-zero-start-v1";
if (localStorage.getItem(zeroStartMarker) !== "done") {
  localStorage.removeItem("budget-categories");
  localStorage.removeItem("fixed-expenses");
  localStorage.removeItem("expense-history");
  localStorage.setItem(zeroStartMarker, "done");
}

const categories = [
  { name: "Moradia", symbol: "⌂", color: "#ef4f5e", planned: 0, actual: 0 },
  { name: "Alimentação", symbol: "♨", color: "#d98b42", planned: 0, actual: 0 },
  { name: "Transporte", symbol: "▰", color: "#f06b5c", planned: 0, actual: 0 },
  { name: "Saúde", symbol: "♥", color: "#a06f9a", planned: 0, actual: 0 },
  { name: "Educação", symbol: "◆", color: "#e0b64b", planned: 0, actual: 0 },
  { name: "Lazer", symbol: "●", color: "#68a2d1", planned: 0, actual: 0 },
  { name: "Serviços", symbol: "⚙", color: "#8694a4", planned: 0, actual: 0 },
  { name: "Outros", symbol: "•••", color: "#67ad85", planned: 0, actual: 0 },
];

const addedCategoryColors = ["#ff6b77", "#db7b60", "#bb78b2", "#d5a84c", "#6eacd2"];
const essentialCategoryNames = new Set(["Moradia", "Alimentação", "Transporte", "Saúde"]);
const pendingCategories = [];
let nextPendingCategoryId = 1;
const initialCategoryCount = categories.length;
let goals = 1500;
const storedCategories = localStorage.getItem("budget-categories");
if (storedCategories) {
  JSON.parse(storedCategories).forEach((stored, index) => {
    const category = categories[index];
    if (
      typeof stored.name === "string" &&
      Number.isFinite(stored.planned) &&
      stored.planned >= 0 &&
      Number.isFinite(stored.actual) &&
      stored.actual >= 0
    ) {
      if (category && stored.name === category.name) {
        category.planned = stored.planned;
        category.actual = stored.actual;
      } else if (!category && stored.name.trim()) {
        categories.push({
          name: stored.name,
          symbol: "●",
          color: addedCategoryColors[(index - initialCategoryCount) % addedCategoryColors.length],
          planned: stored.planned,
          actual: stored.actual,
        });
      }
    }
  });
}

const storedFixedExpenses = localStorage.getItem("fixed-expenses");
let fixedExpenses = storedFixedExpenses ? JSON.parse(storedFixedExpenses) : [];

function persistFixedExpenses() {
  localStorage.setItem("fixed-expenses", JSON.stringify(fixedExpenses));
  if (currentProfile) {
    writeLocalProfileData(currentProfile, snapshotCurrentProfile());
  }
  scheduleCloudSave();
}

let nextFixedExpenseId = fixedExpenses.reduce(
  (nextId, expense) => Math.max(nextId, expense.id + 1),
  1,
);

const storedIncome = localStorage.getItem("budget-income");
const parsedIncome = Number(storedIncome);
let income = storedIncome !== null && Number.isFinite(parsedIncome) && parsedIncome >= 0
  ? parsedIncome
  : 8500;
const storedExpenseHistory = localStorage.getItem("expense-history");
let expenseHistory = storedExpenseHistory ? JSON.parse(storedExpenseHistory) : [];
let editingExpenseId = null;
let nextExpenseId = expenseHistory.reduce(
  (nextId, expense) => Math.max(nextId, expense.id + 1),
  1,
);
let editingCategoryIndex = null;
let editingPlannedCategoryIndex = null;
const currency = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
let supabaseClient = null;
let currentProfile = null;
let cloudProfiles = null;
let syncCredentials = null;
let syncReady = false;
let cloudSaveTimer = null;
let cloudSaveQueue = Promise.resolve();

const categoryRows = document.querySelector("#category-rows");
const categoryTotal = document.querySelector("#category-total");
const categoryLegend = document.querySelector("#category-legend");
const donutChart = document.querySelector("#donut-chart");
const expenseForm = document.querySelector("#expense-form");
const expenseCategory = document.querySelector("#expense-category");
const expenseDescription = document.querySelector("#expense-description");
const expenseAmount = document.querySelector("#expense-amount");
const formMessage = document.querySelector("#form-message");
const expenseHistoryRows = document.querySelector("#expense-history-rows");
const historyEmpty = document.querySelector("#history-empty");
const historyCount = document.querySelector("#history-count");
const incomeCard = document.querySelector("#income-card");
const incomeDialog = document.querySelector("#income-dialog");
const incomeForm = document.querySelector("#income-form");
const incomeInput = document.querySelector("#income-input");
const fixedExpensesCard = document.querySelector("#fixed-expenses-card");
const fixedExpensesDialog = document.querySelector("#fixed-expenses-dialog");
const fixedExpenseForm = document.querySelector("#fixed-expense-form");
const fixedExpenseName = document.querySelector("#fixed-expense-name");
const fixedExpenseCategory = document.querySelector("#fixed-expense-category");
const fixedExpenseValue = document.querySelector("#fixed-expense-value");
const fixedExpenseList = document.querySelector("#fixed-expense-list");

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => {
    const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return entities[character];
  });
}

function persistCategories() {
  localStorage.setItem(
    "budget-categories",
    JSON.stringify(categories.map(({ name, symbol, color, planned, actual }) => ({ name, symbol, color, planned, actual }))),
  );
  if (currentProfile) {
    writeLocalProfileData(currentProfile, snapshotCurrentProfile());
  }
  scheduleCloudSave();
}

function persistExpenseHistory() {
  localStorage.setItem("expense-history", JSON.stringify(expenseHistory));
  if (currentProfile) {
    writeLocalProfileData(currentProfile, snapshotCurrentProfile());
  }
  scheduleCloudSave();
}

function snapshotCurrentProfile() {
  return {
    income,
    goals,
    categories: categories.map((category) => ({ ...category })),
    fixedExpenses: fixedExpenses.map((expense) => ({ ...expense })),
    expenseHistory: expenseHistory.map((expense) => ({ ...expense })),
  };
}

function emptyProfileData() {
  return {
    income: 0,
    goals: 0,
    categories: categories.slice(0, initialCategoryCount).map((category) => ({
      ...category,
      planned: 0,
      actual: 0,
    })),
    fixedExpenses: [],
    expenseHistory: [],
  };
}

function normalizeProfileData(profileData, profileName) {
  if (
    !profileData ||
    !Number.isFinite(profileData.income) ||
    profileData.income < 0 ||
    !Number.isFinite(profileData.goals) ||
    profileData.goals < 0 ||
    !Array.isArray(profileData.categories) ||
    !Array.isArray(profileData.fixedExpenses) ||
    !Array.isArray(profileData.expenseHistory)
  ) {
    throw new Error(`Os dados do orçamento ${profileName} estão inválidos.`);
  }

  const normalizedCategories = profileData.categories.map((category) => {
    if (
      !category ||
      typeof category.name !== "string" ||
      !category.name.trim() ||
      !Number.isFinite(category.planned) ||
      category.planned < 0 ||
      !Number.isFinite(category.actual) ||
      category.actual < 0
    ) {
      throw new Error(`Uma categoria do orçamento ${profileName} está inválida.`);
    }
    return {
      name: category.name,
      symbol: typeof category.symbol === "string" ? category.symbol : "●",
      color: typeof category.color === "string" && /^#[\da-f]{6}$/i.test(category.color)
        ? category.color
        : "#8694a4",
      planned: category.planned,
      actual: category.actual,
    };
  });
  const normalizedFixedExpenses = profileData.fixedExpenses.map((expense) => {
    if (
      !expense ||
      !Number.isSafeInteger(expense.id) ||
      typeof expense.name !== "string" ||
      !Number.isFinite(expense.amount) ||
      expense.amount <= 0 ||
      typeof expense.category !== "string"
    ) {
      throw new Error(`Uma despesa fixa do orçamento ${profileName} está inválida.`);
    }
    return { ...expense };
  });
  const normalizedExpenseHistory = profileData.expenseHistory.map((expense) => {
    if (
      !expense ||
      !Number.isSafeInteger(expense.id) ||
      typeof expense.description !== "string" ||
      !Number.isFinite(expense.amount) ||
      expense.amount <= 0 ||
      typeof expense.category !== "string" ||
      typeof expense.date !== "string"
    ) {
      throw new Error(`Uma despesa do histórico de ${profileName} está inválida.`);
    }
    return { ...expense };
  });

  return {
    income: profileData.income,
    goals: profileData.goals,
    categories: normalizedCategories,
    fixedExpenses: normalizedFixedExpenses,
    expenseHistory: normalizedExpenseHistory,
  };
}

function writeLocalProfileData(profileName, profileData) {
  const serialized = JSON.stringify(profileData);
  localStorage.setItem(`budget-profile-${profileName}`, serialized);
  if (profileName === currentProfile) {
    localStorage.setItem("budget-income", String(profileData.income));
    localStorage.setItem("budget-goals", String(profileData.goals));
    localStorage.setItem("budget-categories", JSON.stringify(profileData.categories));
    localStorage.setItem("fixed-expenses", JSON.stringify(profileData.fixedExpenses));
    localStorage.setItem("expense-history", JSON.stringify(profileData.expenseHistory));
  }
}

function applyProfileData(profileName, profileData) {
  currentProfile = profileName;
  income = profileData.income;
  goals = profileData.goals;
  categories.splice(0, categories.length, ...profileData.categories.map((category) => ({ ...category })));
  fixedExpenses = profileData.fixedExpenses.map((expense) => ({ ...expense }));
  expenseHistory = profileData.expenseHistory.map((expense) => ({ ...expense }));
  nextFixedExpenseId = fixedExpenses.reduce((nextId, expense) => Math.max(nextId, expense.id + 1), 1);
  nextExpenseId = expenseHistory.reduce((nextId, expense) => Math.max(nextId, expense.id + 1), 1);
  pendingCategories.length = 0;
  editingExpenseId = null;
  editingCategoryIndex = null;
  editingPlannedCategoryIndex = null;
  localStorage.setItem('budget-active-profile', profileName);
  document.querySelector('#active-profile').value = profileName;
  writeLocalProfileData(profileName, profileData);
  refreshCategorySelects();
  renderDashboard();
}

function initializeLocalProfiles() {
  const casaStorage = localStorage.getItem('budget-profile-casa');
  const pessoalStorage = localStorage.getItem('budget-profile-pessoal');
  const casaData = casaStorage
    ? normalizeProfileData(JSON.parse(casaStorage), 'Casa')
    : normalizeProfileData(snapshotCurrentProfile(), 'Casa');
  const pessoalData = pessoalStorage
    ? normalizeProfileData(JSON.parse(pessoalStorage), 'Pessoal')
    : emptyProfileData();
  cloudProfiles = { casa: casaData, pessoal: pessoalData };
  const savedProfile = localStorage.getItem('budget-active-profile');
  const profileName = savedProfile === 'pessoal' ? 'pessoal' : 'casa';
  applyProfileData(profileName, cloudProfiles[profileName]);
}

function enqueueCloudSave(credentials, data) {
  cloudSaveQueue = cloudSaveQueue
    .then(async () => {
      if (!supabaseClient || !syncReady || syncCredentials.syncId !== credentials.syncId) {
        return;
      }
      const { error } = await supabaseClient.rpc('save_budget_sync', {
        p_sync_id: credentials.syncId,
        p_token: credentials.syncToken,
        p_data: data,
      });
      if (error) {
        throw error;
      }
      if (syncCredentials.syncId === credentials.syncId) {
        document.querySelector('#sync-status').textContent = 'Sincronizado';
      }
    })
    .catch((error) => {
      console.error('Falha ao sincronizar o orçamento:', error);
      if (syncCredentials && syncCredentials.syncId === credentials.syncId) {
        document.querySelector('#sync-status').textContent = `Erro ao sincronizar: ${error.message}`;
      }
    });
  return cloudSaveQueue;
}

function scheduleCloudSave() {
  if (!supabaseClient || !syncReady || !syncCredentials || !currentProfile || !cloudProfiles) {
    return;
  }

  cloudProfiles[currentProfile] = snapshotCurrentProfile();
  writeLocalProfileData(currentProfile, cloudProfiles[currentProfile]);
  document.querySelector('#sync-status').textContent = 'Salvando…';
  if (cloudSaveTimer !== null) {
    clearTimeout(cloudSaveTimer);
  }
  cloudSaveTimer = window.setTimeout(() => {
    cloudSaveTimer = null;
    const credentials = { ...syncCredentials };
    const data = JSON.parse(JSON.stringify({ profiles: cloudProfiles }));
    enqueueCloudSave(credentials, data);
  }, 600);
}

async function flushCloudSave() {
  if (cloudSaveTimer !== null && syncCredentials && cloudProfiles) {
    clearTimeout(cloudSaveTimer);
    cloudSaveTimer = null;
    cloudProfiles[currentProfile] = snapshotCurrentProfile();
    writeLocalProfileData(currentProfile, cloudProfiles[currentProfile]);
    const credentials = { ...syncCredentials };
    const data = JSON.parse(JSON.stringify({ profiles: cloudProfiles }));
    enqueueCloudSave(credentials, data);
  }
  await cloudSaveQueue;
}
function minimumCategoryActual(categoryName) {
  const fixedTotal = fixedExpenses
    .filter((expense) => expense.category === categoryName)
    .reduce((total, expense) => total + expense.amount, 0);
  const historyTotal = expenseHistory
    .filter((expense) => expense.category === categoryName)
    .reduce((total, expense) => total + expense.amount, 0);
  return fixedTotal + historyTotal;
}

function renderExpenseHistory() {
  const dateTime = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });
  const sortedExpenses = [...expenseHistory].sort(
    (first, second) => new Date(second.date) - new Date(first.date),
  );

  expenseHistoryRows.innerHTML = sortedExpenses
    .map((expense) => {
      const category = categories.find((item) => item.name === expense.category);
      const categoryColor = category ? category.color : "#687783";
      const formattedDate = Number.isNaN(new Date(expense.date).getTime())
        ? "Data indisponível"
        : dateTime.format(new Date(expense.date));
      const isEditing = editingExpenseId === expense.id;
      return `<tr data-expense-id="${expense.id}" class="${isEditing ? "history-row is-editing" : "history-row"}">
        <td>${formattedDate}</td>
        <td>${isEditing
          ? `<select class="history-edit-control" data-field="category" aria-label="Categoria da despesa" required>
              ${categories.map((item) => `<option value="${escapeHtml(item.name)}" ${item.name === expense.category ? "selected" : ""}>${escapeHtml(item.name)}</option>`).join("")}
            </select>`
          : `<span class="category-tag" style="--tag-color:${categoryColor}">${escapeHtml(expense.category)}</span>`}</td>
        <td>${isEditing
          ? `<input class="history-edit-control" data-field="description" type="text" maxlength="60" value="${escapeHtml(expense.description)}" aria-label="Descrição da despesa" required />`
          : escapeHtml(expense.description)}</td>
        <td>${isEditing
          ? `<input class="history-edit-control history-amount-input" data-field="amount" type="number" min="0.01" step="0.01" value="${expense.amount}" aria-label="Valor da despesa" required />`
          : currency.format(expense.amount)}</td>
        <td class="history-actions">
          ${isEditing
            ? `<button type="button" data-action="save">Salvar</button><button type="button" data-action="cancel">Cancelar</button>`
            : `<button type="button" data-action="edit">Editar</button><button type="button" data-action="remove">Remover</button>`}
        </td>
      </tr>`;
    })
    .join("");

  historyEmpty.hidden = expenseHistory.length > 0;
  historyCount.textContent = `${expenseHistory.length} ${expenseHistory.length === 1 ? "despesa" : "despesas"}`;
}

function saveExpenseHistoryEdit(row) {
  const expenseId = Number(row.dataset.expenseId);
  const expense = expenseHistory.find((item) => item.id === expenseId);
  const descriptionInput = row.querySelector('[data-field="description"]');
  const categoryInput = row.querySelector('[data-field="category"]');
  const amountInput = row.querySelector('[data-field="amount"]');
  const description = descriptionInput.value.trim();
  const amount = Number(amountInput.value);
  const oldCategory = expense && categories.find((item) => item.name === expense.category);
  const newCategory = categories.find((item) => item.name === categoryInput.value);

  if (!description) {
    descriptionInput.setCustomValidity("Digite o que foi comprado ou pago.");
    descriptionInput.reportValidity();
    descriptionInput.addEventListener("input", () => descriptionInput.setCustomValidity(""), { once: true });
    return;
  }
  if (!amountInput.reportValidity()) {
    return;
  }
  if (!expense || !oldCategory || !newCategory) {
    formMessage.textContent = "Não foi possível localizar a despesa ou sua categoria.";
    return;
  }

  oldCategory.actual -= expense.amount;
  newCategory.actual += amount;
  expense.description = description;
  expense.category = newCategory.name;
  expense.amount = amount;
  editingExpenseId = null;
  persistCategories();
  persistExpenseHistory();
  renderDashboard();
  formMessage.textContent = "Despesa atualizada no histórico e no orçamento.";
}

function removeExpenseHistoryItem(expenseId) {
  const expense = expenseHistory.find((item) => item.id === expenseId);
  const category = expense && categories.find((item) => item.name === expense.category);
  if (!expense || !category) {
    formMessage.textContent = "Não foi possível localizar essa despesa no orçamento.";
    return;
  }

  expenseHistory = expenseHistory.filter((item) => item.id !== expenseId);
  category.actual = Math.max(minimumCategoryActual(category.name), category.actual - expense.amount);
  persistCategories();
  persistExpenseHistory();
  renderDashboard();
  formMessage.textContent = "Despesa removida do histórico e dos cálculos.";
}

function refreshCategorySelects() {
  expenseCategory.replaceChildren();
  fixedExpenseCategory.replaceChildren();

  const categoryPlaceholder = document.createElement("option");
  categoryPlaceholder.value = "";
  categoryPlaceholder.textContent = "Selecione a categoria";
  categoryPlaceholder.disabled = true;
  categoryPlaceholder.selected = true;
  fixedExpenseCategory.append(categoryPlaceholder);

  categories.forEach((category, index) => {
    const expenseOption = document.createElement("option");
    expenseOption.value = String(index);
    expenseOption.textContent = category.name;
    expenseCategory.append(expenseOption);

    const fixedExpenseOption = document.createElement("option");
    fixedExpenseOption.value = String(index);
    fixedExpenseOption.textContent = category.name;
    fixedExpenseCategory.append(fixedExpenseOption);
  });
}

function renderDashboard() {
  const actualTotal = categories.reduce((total, category) => total + category.actual, 0);
  const plannedTotal = categories.reduce((total, category) => total + category.planned, 0);
  const availableBalance = income - actualTotal;
  const fixedExpensesTotal = fixedExpenses.reduce((total, expense) => total + expense.amount, 0);
  const essentialExpensesTotal = categories
    .filter((category) => essentialCategoryNames.has(category.name))
    .reduce((total, category) => total + category.actual, 0);
  const percentage = income > 0 ? Math.min(Math.round((actualTotal / income) * 100), 100) : 0;
  let accumulatedPercentage = 0;
  document.querySelector("#page-title").textContent = currentProfile
    ? `Orçamento ${currentProfile === "casa" ? "Casa" : "Pessoal"}`
    : "Orçamento mensal";

  categoryRows.innerHTML = categories
    .map((category, index) => {
      const difference = category.planned - category.actual;
      const differenceClass = difference < 0 ? "negative" : "positive";
      const isEditing = editingCategoryIndex === index;
      const isEditingPlanned = editingPlannedCategoryIndex === index;
      const isEditingRow = isEditing || isEditingPlanned;
      return `<tr
        class="${isEditingRow ? "editable-row is-editing" : "editable-row"}"
        data-category-index="${index}"
        tabindex="0"
        aria-label="${escapeHtml(category.name)}. Duplo clique ou pressione Enter para editar."
        title="Duplo clique ou pressione Enter para editar"
      >
        <td><span class="category-symbol" aria-hidden="true">${escapeHtml(category.symbol)}</span>${escapeHtml(category.name)}</td>
        <td class="planned-cell">${isEditingRow
          ? `<input class="table-edit-input" data-field="planned" type="number" min="0" step="0.01" value="${category.planned}" aria-label="Planejado para ${escapeHtml(category.name)}" required />`
          : category.planned === 0
            ? `<button class="planned-zero-button" type="button" data-action="edit-planned" aria-label="Definir valor planejado para ${escapeHtml(category.name)}" title="Clique para definir o valor planejado">${currency.format(category.planned)}</button>`
            : currency.format(category.planned)}</td>
        <td>${currency.format(category.actual)}</td>
        <td class="difference ${differenceClass}">
          ${currency.format(difference)}
          ${isEditingRow
            ? `<div class="table-edit-actions">
                <button type="button" data-action="save">Salvar</button>
                <button type="button" data-action="cancel">Cancelar</button>
              </div>`
            : ""}
        </td>
      </tr>`;
    })
    .join("") +
    pendingCategories
      .map(
        (pending) => `<tr class="editable-row is-editing new-category-row" data-pending-id="${pending.id}">
            <td><input class="table-edit-input category-name-input" data-field="name" type="text" maxlength="50" placeholder="Nome da despesa" aria-label="Nome da nova despesa" required /></td>
            <td><input class="table-edit-input" data-field="planned" type="number" min="0" step="0.01" placeholder="0,00" aria-label="Valor planejado" required /></td>
            <td>${currency.format(0)}</td>
            <td class="difference positive pending-difference">
              ${currency.format(0)}
              <div class="table-edit-actions">
                <button type="button" data-action="save-new">Salvar</button>
                <button type="button" data-action="cancel-new">Cancelar</button>
              </div>
            </td>
        </tr>`,
      )
      .join("");

  categoryTotal.innerHTML = `<tr>
    <td>Total</td>
    <td>${currency.format(plannedTotal)}</td>
    <td>${currency.format(actualTotal)}</td>
    <td>${currency.format(plannedTotal - actualTotal)} <button class="add-category-button" type="button" data-action="add-category" aria-label="Adicionar nova despesa" title="Adicionar despesa">+</button></td>
  </tr>`;

  categoryLegend.innerHTML = categories
    .map(
      (category) =>
        `<li><span class="legend-swatch" style="background:${category.color}" aria-hidden="true"></span>${escapeHtml(category.name)}</li>`,
    )
    .join("");

  const chartStops = categories.map((category) => {
    const start = accumulatedPercentage;
    accumulatedPercentage += actualTotal === 0 ? 0 : (category.actual / actualTotal) * 100;
    return `${category.color} ${start}% ${accumulatedPercentage}%`;
  });
  donutChart.style.background =
    actualTotal === 0 ? "#303a46" : `conic-gradient(${chartStops.join(", ")})`;
  donutChart.setAttribute(
    "aria-label",
    `Gráfico de gastos por categoria, total de ${currency.format(actualTotal)}`,
  );

  document.querySelector("#chart-total").textContent = currency.format(actualTotal);
  document.querySelector("#realized-total").textContent = currency.format(actualTotal);
  document.querySelector("#income-value").textContent = currency.format(income);
  document.querySelector("#goals-value").textContent = currency.format(goals);
  document.querySelector("#essentials-value").textContent = currency.format(essentialExpensesTotal);
  document.querySelector("#balance-value").textContent = currency.format(availableBalance);
  document.querySelector("#tip-balance").textContent = `${currency.format(availableBalance)} disponíveis`;
  document.querySelector(".progress-totals div + div strong").textContent = currency.format(income);
  document.querySelector("#progress-percent").textContent = `${percentage}%`;
  document.querySelector("#progress-fill").style.width = `${percentage}%`;
  document.querySelector(".progress-track").setAttribute("aria-valuenow", percentage);
  incomeCard.setAttribute(
    "aria-label",
    `Renda líquida: ${currency.format(income)}. Clique para alterar.`,
  );
  fixedExpensesCard.setAttribute(
    "aria-label",
    `Gastos essenciais: ${currency.format(essentialExpensesTotal)}. Clique para cadastrar despesas fixas.`,
  );
  document.querySelector("#fixed-expense-total").textContent = currency.format(fixedExpensesTotal);
  fixedExpenseList.replaceChildren();
  fixedExpenses.forEach((expense) => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    const amount = document.createElement("strong");
    const removeButton = document.createElement("button");
    name.textContent =
      expense.category && expense.category !== expense.name
        ? `${expense.name} · ${expense.category}`
        : expense.name;
    amount.textContent = currency.format(expense.amount);
    removeButton.type = "button";
    removeButton.className = "remove-fixed-expense";
    removeButton.dataset.expenseId = String(expense.id);
    removeButton.setAttribute("aria-label", `Remover ${expense.name}`);
    removeButton.textContent = "Remover";
    item.append(name, amount, removeButton);
    fixedExpenseList.append(item);
  });
  renderExpenseHistory();
}

function addPendingCategory() {
  const pending = { id: nextPendingCategoryId++ };
  pendingCategories.push(pending);
  renderDashboard();
  categoryRows
    .querySelector(`[data-pending-id="${pending.id}"] [data-field="name"]`)
    .focus();
}

function cancelPendingCategory(row) {
  const pendingId = Number(row.dataset.pendingId);
  pendingCategories.splice(
    pendingCategories.findIndex((pending) => pending.id === pendingId),
    1,
  );
  renderDashboard();
}

function savePendingCategory(row) {
  const nameInput = row.querySelector('[data-field="name"]');
  const plannedInput = row.querySelector('[data-field="planned"]');
  const name = nameInput.value.trim();

  if (!name) {
    nameInput.setCustomValidity("Digite o nome da despesa.");
    nameInput.reportValidity();
    nameInput.addEventListener("input", () => nameInput.setCustomValidity(""), { once: true });
    return;
  }
  if (!plannedInput.reportValidity()) {
    return;
  }

  categories.push({
    name,
    symbol: "●",
    color: addedCategoryColors[(categories.length - initialCategoryCount) % addedCategoryColors.length],
    planned: Number(plannedInput.value),
    actual: 0,
  });
  pendingCategories.splice(
    pendingCategories.findIndex((pending) => pending.id === Number(row.dataset.pendingId)),
    1,
  );
  persistCategories();
  renderDashboard();
  refreshCategorySelects();
}

function startEditingCategory(row) {
  if (editingCategoryIndex !== null || editingPlannedCategoryIndex !== null) {
    return;
  }

  editingCategoryIndex = Number(row.dataset.categoryIndex);
  renderDashboard();
  categoryRows.querySelector('[data-field="planned"]').focus();
}

function startEditingPlannedCategory(row) {
  if (editingCategoryIndex !== null || editingPlannedCategoryIndex !== null) {
    return;
  }

  editingPlannedCategoryIndex = Number(row.dataset.categoryIndex);
  renderDashboard();
  categoryRows.querySelector('[data-field="planned"]').focus();
}

function cancelCategoryEdit() {
  editingCategoryIndex = null;
  editingPlannedCategoryIndex = null;
  renderDashboard();
}

function saveCategoryEdit(row) {
  const index = Number(row.dataset.categoryIndex);
  const plannedInput = row.querySelector('[data-field="planned"]');
  if (!plannedInput.reportValidity()) {
    return;
  }

  categories[index].planned = Number(plannedInput.value);
  persistCategories();
  editingCategoryIndex = null;
  editingPlannedCategoryIndex = null;
  renderDashboard();
}

categoryRows.addEventListener("dblclick", (event) => {
  const row = event.target.closest("tr[data-category-index]");
  if (row && !row.classList.contains("is-editing")) {
    startEditingCategory(row);
  }
});

categoryRows.addEventListener("keydown", (event) => {
  const row = event.target.closest("tr[data-category-index], tr[data-pending-id]");
  if (!row) {
    return;
  }

  if (event.target.closest('[data-action="edit-planned"]')) {
    return;
  }

  if (row.classList.contains("is-editing")) {
    if (event.key === "Escape") {
      event.preventDefault();
      if (row.dataset.pendingId) {
        cancelPendingCategory(row);
      } else {
        cancelCategoryEdit();
      }
    } else if (event.key === "Enter" && event.target.matches(".table-edit-input")) {
      event.preventDefault();
      if (row.dataset.pendingId) {
        savePendingCategory(row);
      } else {
        saveCategoryEdit(row);
      }
    }
    return;
  }

  if (event.key === "Enter") {
    event.preventDefault();
    startEditingCategory(row);
  }
});

categoryRows.addEventListener("click", (event) => {
  const plannedButton = event.target.closest('[data-action="edit-planned"]');
  if (plannedButton) {
    const plannedRow = plannedButton.closest("tr[data-category-index]");
    if (plannedRow) {
      startEditingPlannedCategory(plannedRow);
      return;
    }
  }

  const button = event.target.closest("button[data-action]");
  if (!button) {
    return;
  }

  if (button.dataset.action === "save-new" || button.dataset.action === "cancel-new") {
    const row = button.closest("tr[data-pending-id]");
    if (button.dataset.action === "save-new") {
      savePendingCategory(row);
    } else {
      cancelPendingCategory(row);
    }
    return;
  }

  const row = button.closest("tr[data-category-index]");
  if (button.dataset.action === "save") {
    saveCategoryEdit(row);
  } else if (button.dataset.action === "cancel") {
    cancelCategoryEdit();
  }
});

categoryRows.addEventListener("input", (event) => {
  if (!event.target.matches('[data-field="planned"]')) {
    return;
  }

  const row = event.target.closest("tr[data-pending-id]");
  if (!row) {
    return;
  }

  const planned = Number(row.querySelector('[data-field="planned"]').value) || 0;
  const difference = planned;
  const differenceCell = row.querySelector(".pending-difference");
  differenceCell.firstChild.textContent = `${currency.format(difference)} `;
  differenceCell.classList.toggle("negative", difference < 0);
  differenceCell.classList.toggle("positive", difference >= 0);
});

categoryTotal.addEventListener("click", (event) => {
  if (event.target.closest('[data-action="add-category"]')) {
    addPendingCategory();
  }
});

function openIncomeDialog() {
  incomeInput.value = String(income);
  incomeDialog.showModal();
  incomeInput.focus();
}

incomeCard.addEventListener("click", openIncomeDialog);
incomeCard.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    openIncomeDialog();
  }
});

document.querySelector("#close-income-dialog").addEventListener("click", () => {
  incomeDialog.close();
});
document.querySelector("#cancel-income").addEventListener("click", () => {
  incomeDialog.close();
});

incomeDialog.addEventListener("click", (event) => {
  if (event.target === incomeDialog) {
    incomeDialog.close();
  }
});

incomeForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const updatedIncome = Number(incomeInput.value);
  if (!Number.isFinite(updatedIncome) || updatedIncome <= 0) {
    incomeInput.reportValidity();
    return;
  }

  income = updatedIncome;
  localStorage.setItem("budget-income", String(income));
  if (currentProfile) {
    writeLocalProfileData(currentProfile, snapshotCurrentProfile());
  }
  scheduleCloudSave();
  renderDashboard();
  incomeDialog.close();
});

function openFixedExpensesDialog() {
  renderDashboard();
  fixedExpensesDialog.showModal();
  fixedExpenseName.focus();
}

fixedExpensesCard.addEventListener("click", openFixedExpensesDialog);
fixedExpensesCard.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    openFixedExpensesDialog();
  }
});

document.querySelector("#close-fixed-expenses").addEventListener("click", () => {
  fixedExpensesDialog.close();
});

fixedExpensesDialog.addEventListener("click", (event) => {
  if (event.target === fixedExpensesDialog) {
    fixedExpensesDialog.close();
  }
});

fixedExpenseForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const name = fixedExpenseName.value.trim();
  const category = categories[Number(fixedExpenseCategory.value)];
  const amount = Number(fixedExpenseValue.value);
  if (!name || !category || !Number.isFinite(amount) || amount <= 0) {
    return;
  }

  fixedExpenses.push({
    id: nextFixedExpenseId++,
    name,
    amount,
    category: category.name,
    included: true,
  });
  category.actual += amount;
  persistCategories();
  persistFixedExpenses();
  fixedExpenseForm.reset();
  renderDashboard();
  fixedExpenseName.focus();
});

fixedExpenseList.addEventListener("click", (event) => {
  const removeButton = event.target.closest(".remove-fixed-expense");
  if (!removeButton) {
    return;
  }

  const expenseId = Number(removeButton.dataset.expenseId);
  const removedExpense = fixedExpenses.find((expense) => expense.id === expenseId);
  if (removedExpense && removedExpense.included) {
    const category = categories.find((item) => item.name === removedExpense.category);
    if (category) {
      category.actual = Math.max(0, category.actual - removedExpense.amount);
    }
  }
  fixedExpenses = fixedExpenses.filter((expense) => expense.id !== expenseId);
  persistCategories();
  persistFixedExpenses();
  renderDashboard();
});

expenseHistoryRows.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) {
    return;
  }

  const row = button.closest("tr[data-expense-id]");
  const expenseId = Number(row.dataset.expenseId);
  if (button.dataset.action === "edit") {
    editingExpenseId = expenseId;
    renderExpenseHistory();
    expenseHistoryRows
      .querySelector(`[data-expense-id="${expenseId}"] [data-field="description"]`)
      .focus();
  } else if (button.dataset.action === "cancel") {
    editingExpenseId = null;
    renderExpenseHistory();
  } else if (button.dataset.action === "save") {
    saveExpenseHistoryEdit(row);
  } else if (button.dataset.action === "remove") {
    removeExpenseHistoryItem(expenseId);
  }
});

expenseHistoryRows.addEventListener("keydown", (event) => {
  const row = event.target.closest("tr[data-expense-id]");
  if (!row || !row.classList.contains("is-editing")) {
    return;
  }

  if (event.key === "Escape") {
    editingExpenseId = null;
    renderExpenseHistory();
  } else if (event.key === "Enter" && event.target.matches(".history-edit-control")) {
    event.preventDefault();
    saveExpenseHistoryEdit(row);
  }
});

refreshCategorySelects();

expenseForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const category = categories[Number(expenseCategory.value)];
  const amount = Number(expenseAmount.value);
  const description = expenseDescription.value.trim();

  if (!category || !description || !Number.isFinite(amount) || amount <= 0) {
    formMessage.textContent = "Informe a categoria, a descrição e um valor válido.";
    return;
  }

  category.actual += amount;
  const expense = {
    id: nextExpenseId++,
    category: category.name,
    description,
    amount,
    date: new Date().toISOString(),
  };
  expenseHistory.push(expense);
  persistCategories();
  persistExpenseHistory();
  renderDashboard();
  formMessage.textContent = `${currency.format(amount)} em ${category.name.toLowerCase()} (${expense.description}) adicionado ao histórico.`;
  expenseForm.reset();
});

renderDashboard();

const appLoading = document.querySelector("#app-loading");
const dashboard = document.querySelector("#dashboard");
const activeProfile = document.querySelector("#active-profile");
const cloudDialog = document.querySelector("#cloud-dialog");
const cloudSettingsButton = document.querySelector("#cloud-settings-button");
const cloudMessage = document.querySelector("#cloud-message");
const cloudUnconfigured = document.querySelector("#cloud-unconfigured");
const cloudConnected = document.querySelector("#cloud-connected");
const cloudCodeInput = document.querySelector("#cloud-code-input");
const cloudCodeDisplay = document.querySelector("#cloud-code-display");

function setCloudMessage(message, isError = false) {
  cloudMessage.textContent = message;
  cloudMessage.classList.toggle("is-error", isError);
}

function updateCloudControls() {
  const connected = Boolean(syncCredentials);
  cloudSettingsButton.textContent = connected ? "Código da nuvem" : "Ativar nuvem";
  cloudUnconfigured.hidden = connected;
  cloudConnected.hidden = !connected;
  if (connected) {
    cloudCodeDisplay.value = `${syncCredentials.syncId}.${syncCredentials.syncToken}`;
  }
}

function generateSyncCredentials() {
  if (!window.crypto || !window.crypto.getRandomValues) {
    throw new Error("Seu navegador não oferece geração segura de código. Abra o site usando HTTPS.");
  }
  const bytes = window.crypto.getRandomValues(new Uint8Array(48));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const syncId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  return { syncId, syncToken: hex.slice(32) };
}

function parseSyncCode(code) {
  const parts = code.trim().split(".");
  if (
    parts.length !== 2 ||
    !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(parts[0]) ||
    !/^[\da-f]{64}$/i.test(parts[1])
  ) {
    throw new Error("Código inválido. Confira se copiou o código completo.");
  }
  return { syncId: parts[0].toLowerCase(), syncToken: parts[1].toLowerCase() };
}

async function fetchCloudProfiles(credentials) {
  const { data, error } = await supabaseClient.rpc("load_budget_sync", {
    p_sync_id: credentials.syncId,
    p_token: credentials.syncToken,
  });
  if (error) {
    throw new Error(`Não foi possível carregar os dados da nuvem: ${error.message}`);
  }
  if (!data || !data.profiles || !data.profiles.casa || !data.profiles.pessoal) {
    throw new Error("O conteúdo da nuvem está incompleto; os dados locais foram preservados.");
  }
  return {
    casa: normalizeProfileData(data.profiles.casa, "Casa"),
    pessoal: normalizeProfileData(data.profiles.pessoal, "Pessoal"),
  };
}

async function createCloudSync() {
  if (!supabaseClient) {
    throw new Error("Configure a URL e a chave pública anon em supabase-config.js.");
  }
  const credentials = generateSyncCredentials();
  const data = JSON.parse(JSON.stringify({ profiles: cloudProfiles }));
  const { error } = await supabaseClient.rpc("create_budget_sync", {
    p_sync_id: credentials.syncId,
    p_token: credentials.syncToken,
    p_data: data,
  });
  if (error) {
    throw new Error(`Não foi possível criar a sincronização: ${error.message}`);
  }
  syncCredentials = credentials;
  syncReady = true;
  localStorage.setItem("budget-sync-credentials", JSON.stringify(credentials));
  updateCloudControls();
  document.querySelector("#sync-status").textContent = "Sincronizado";
  setCloudMessage("Sincronização criada. Copie o código e use-o no outro dispositivo.");
}

async function connectCloudSync(code) {
  if (!supabaseClient) {
    throw new Error("Configure a URL e a chave pública anon em supabase-config.js.");
  }
  const credentials = parseSyncCode(code);
  const profiles = await fetchCloudProfiles(credentials);
  syncCredentials = credentials;
  cloudProfiles = profiles;
  syncReady = true;
  localStorage.setItem("budget-sync-credentials", JSON.stringify(credentials));
  applyProfileData(currentProfile, cloudProfiles[currentProfile]);
  updateCloudControls();
  document.querySelector("#sync-status").textContent = "Sincronizado";
  setCloudMessage("Conectado. Os dados da nuvem foram carregados neste dispositivo.");
}

async function reconnectCloudSync() {
  if (!syncCredentials || !supabaseClient) {
    throw new Error("A sincronização ainda não está configurada neste dispositivo.");
  }
  document.querySelector("#sync-status").textContent = "Carregando dados…";
  cloudProfiles = await fetchCloudProfiles(syncCredentials);
  syncReady = true;
  applyProfileData(currentProfile, cloudProfiles[currentProfile]);
  document.querySelector("#sync-status").textContent = "Sincronizado";
  setCloudMessage("Dados atualizados da nuvem.");
}

function openCloudDialog() {
  updateCloudControls();
  setCloudMessage("");
  cloudDialog.showModal();
}

cloudSettingsButton.addEventListener("click", openCloudDialog);
document.querySelector("#close-cloud-dialog").addEventListener("click", () => cloudDialog.close());
document.querySelector("#close-cloud-dialog-button").addEventListener("click", () => cloudDialog.close());
cloudDialog.addEventListener("click", (event) => {
  if (event.target === cloudDialog) {
    cloudDialog.close();
  }
});

document.querySelector("#create-cloud-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  setCloudMessage("Criando código seguro e salvando os dados deste PC…");
  try {
    await createCloudSync();
  } catch (error) {
    console.error("Falha ao criar a sincronização:", error);
    setCloudMessage(error.message || "Não foi possível criar a sincronização.", true);
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#connect-cloud-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  setCloudMessage("Conectando e carregando seus dados…");
  try {
    await connectCloudSync(cloudCodeInput.value);
  } catch (error) {
    console.error("Falha ao conectar à sincronização:", error);
    setCloudMessage(error.message || "Não foi possível conectar à nuvem.", true);
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#copy-cloud-code").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(cloudCodeDisplay.value);
    setCloudMessage("Código copiado. Envie-o apenas para seus próprios dispositivos.");
  } catch (error) {
    console.error("Não foi possível copiar o código:", error);
    cloudCodeDisplay.focus();
    cloudCodeDisplay.select();
    setCloudMessage("Selecione o código e copie manualmente. Não o compartilhe com outras pessoas.", true);
  }
});

document.querySelector("#reconnect-cloud-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  setCloudMessage("Atualizando dados…");
  try {
    await reconnectCloudSync();
  } catch (error) {
    console.error("Falha ao atualizar da nuvem:", error);
    syncReady = false;
    setCloudMessage(error.message || "Não foi possível carregar a nuvem.", true);
    document.querySelector("#sync-status").textContent = "Erro ao carregar nuvem";
  } finally {
    button.disabled = false;
  }
});

activeProfile.addEventListener("change", async () => {
  const nextProfile = activeProfile.value;
  if (!cloudProfiles || !cloudProfiles[nextProfile] || nextProfile === currentProfile) {
    return;
  }
  cloudProfiles[currentProfile] = snapshotCurrentProfile();
  writeLocalProfileData(currentProfile, cloudProfiles[currentProfile]);
  if (cloudSaveTimer !== null) {
    await flushCloudSave();
  }
  applyProfileData(nextProfile, cloudProfiles[nextProfile]);
  scheduleCloudSave();
});

async function startApp() {
  initializeLocalProfiles();
  const config = window.budgetSyncConfig;
  if (
    window.supabase &&
    config &&
    typeof config.supabaseUrl === "string" &&
    typeof config.supabaseAnonKey === "string" &&
    config.supabaseUrl.trim() &&
    config.supabaseAnonKey.trim()
  ) {
    supabaseClient = window.supabase.createClient(
      config.supabaseUrl.trim(),
      config.supabaseAnonKey.trim(),
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
  }

  const storedCredentials = localStorage.getItem("budget-sync-credentials");
  if (storedCredentials) {
    const credentials = JSON.parse(storedCredentials);
    if (
      credentials &&
      typeof credentials.syncId === "string" &&
      typeof credentials.syncToken === "string"
    ) {
      syncCredentials = parseSyncCode(`${credentials.syncId}.${credentials.syncToken}`);
    } else {
      throw new Error("O código salvo para sincronização está inválido.");
    }
  }

  if (syncCredentials && supabaseClient) {
    document.querySelector("#sync-status").textContent = "Carregando dados da nuvem…";
    try {
      cloudProfiles = await fetchCloudProfiles(syncCredentials);
      syncReady = true;
      applyProfileData(currentProfile, cloudProfiles[currentProfile]);
      document.querySelector("#sync-status").textContent = "Sincronizado";
    } catch (error) {
      console.error("Falha ao restaurar dados da nuvem:", error);
      syncReady = false;
      document.querySelector("#sync-status").textContent = `Nuvem indisponível: ${error.message}`;
    }
  } else if (syncCredentials) {
    document.querySelector("#sync-status").textContent = "Configure o Supabase para sincronizar";
  } else {
    document.querySelector("#sync-status").textContent = "Salvo neste dispositivo";
  }

  updateCloudControls();
  appLoading.hidden = true;
  dashboard.hidden = false;
}

startApp().catch((error) => {
  console.error("Falha ao iniciar o painel:", error);
  appLoading.textContent = `Não foi possível abrir os dados salvos: ${error.message}`;
});
