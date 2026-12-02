/**
 * Aylık Hesap Gelir-Gider Defteri - Ana Uygulama Mantığı
 * Oluşturan: Hakan Korkmaz (c) 2026
 */
(function () {
    const DB = window.DB;
    const GoogleDrive = window.GoogleDrive || null;
    const Analytics = window.Analytics || {};
    const calculateMonthlyAnalytics = Analytics.calculateMonthlyAnalytics || (() => ({ monthlyTx: [], totalIncome: 0, totalExpense: 0, totalBills: 0, totalInstallments: 0, totalBankDebts: 0, totalOtherExpenses: 0, totalPaidExpenses: 0, totalUnpaidExpenses: 0, netSavings: 0 }));
    const renderCharts = Analytics.renderCharts || (() => {});
    const BILL_CATEGORIES = Analytics.BILL_CATEGORIES || ['su', 'elektrik', 'internet', 'dogalgaz', 'telefon'];

// Kategori Tanımları & İkon Eşleştirmeleri
const CATEGORY_META = {
    su: { name: 'Su Faturası', emoji: '💧', icon: 'droplet', color: '#0ea5e9' },
    elektrik: { name: 'Elektrik Faturası', emoji: '⚡', icon: 'zap', color: '#f59e0b' },
    internet: { name: 'İnternet Faturası', emoji: '🌐', icon: 'wifi', color: '#3b82f6' },
    dogalgaz: { name: 'Doğalgaz Faturası', emoji: '🔥', icon: 'flame', color: '#f97316' },
    telefon: { name: 'Kişisel Telefon Faturam', emoji: '📱', icon: 'smartphone', color: '#8b5cf6' },
    banka: { name: 'Bankaya Yapılan Borçlar', emoji: '🏦', icon: 'landmark', color: '#ef4444' },
    taksit: { name: 'Taksit Gideri', emoji: '💳', icon: 'credit-card', color: '#6366f1' },
    gelir: { name: 'Gelir / Maaş', emoji: '💰', icon: 'arrow-down-left', color: '#10b981' },
    diger: { name: 'Diğer Harcamalar', emoji: '🏷️', icon: 'tag', color: '#64748b' }
};

// Uygulama Durumu (State)
const AppState = {
    activeTab: 'tab-home',
    transactions: [],
    settings: {},
    activeFilter: 'all',
    recordsMonthFilter: new Date().getMonth() + 1,
    searchQuery: '',
    selectedYear: new Date().getFullYear(),
    selectedMonth: new Date().getMonth() + 1,
    currentDetailTx: null,
    tempReceiptDataUrl: null
};

// Uygulamayı Başlat
async function initApp() {
    try {
        // 1. Önce TÜM buton ve gezinme olaylarını derhal bağla
        setupNavigation();
        setupModals();
        setupEventListeners();
        setupAccordions();
        setupYearMonthSelectors();
        setupGoogleDriveUI();

        // 2. Ayarları ve Verileri Yükle
        try {
            await initSettings();
            await loadData();
        } catch (storageErr) {
            console.warn('Depolama başlatma uyarısı:', storageErr);
        }

        // 3. Arayüzü Çiz
        renderAll();

        // 4. Lucide ikonlarını oluştur
        if (window.lucide) {
            lucide.createIcons();
        }
    } catch (e) {
        console.error('Uygulama başlatma hatası:', e);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
} else {
    initApp();
}


// Ayarların Yüklenmesi ve Uygulanması
async function initSettings() {
    AppState.settings = await DB.getSettings();
    applySettingsToDOM(AppState.settings);
}

function applySettingsToDOM(settings) {
    // Renk Teması
    if (settings.themeColor) {
        document.body.setAttribute('data-theme-color', settings.themeColor);
        document.querySelectorAll('.theme-dot').forEach(dot => {
            dot.classList.toggle('active', dot.getAttribute('data-color') === settings.themeColor);
        });
    }

    // Yazı Tipi
    if (settings.fontFamily) {
        document.body.style.setProperty('--app-font', `'${settings.fontFamily}', system-ui, sans-serif`);
        const fontSelect = document.getElementById('settingFontFamily');
        if (fontSelect) fontSelect.value = settings.fontFamily;
    }

    // Koyu Mod
    const darkSelect = document.getElementById('settingDarkMode');
    if (darkSelect) darkSelect.value = settings.darkMode || 'auto';

    applyThemeMode(settings.darkMode);
}

function applyThemeMode(mode) {
    const themeIcon = document.getElementById('themeIcon');
    let isDark = false;

    if (mode === 'dark') {
        document.body.classList.add('dark');
        isDark = true;
    } else if (mode === 'light') {
        document.body.classList.remove('dark');
        isDark = false;
    } else {
        // Sistem Tercihi
        const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        if (prefersDark) {
            document.body.classList.add('dark');
            isDark = true;
        } else {
            document.body.classList.remove('dark');
            isDark = false;
        }
    }

    if (themeIcon) {
        themeIcon.setAttribute('data-lucide', isDark ? 'sun' : 'moon');
        if (window.lucide) lucide.createIcons();
    }

    // Analiz grafiklerini tema moduna göre yeniden çiz
    if (AppState.activeTab === 'tab-analysis') {
        updateAnalysisTab();
    }
}

// Verileri DB'den Çekme
async function loadData() {
    AppState.transactions = await DB.getAllTransactions();
}

// Tüm Görünümleri Güncelle
function renderAll() {
    updatePeriodHeader();
    renderHomeTab();
    renderRecordsTab();
    updateAnalysisTab();
    if (window.Assistant && typeof window.Assistant.onDataChanged === 'function') {
        window.Assistant.onDataChanged();
    }
    if (window.lucide) {
        lucide.createIcons();
    }
}

// Dönem Başlığını Güncelle
function updatePeriodHeader() {
    const monthsTr = [
        'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
        'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'
    ];
    const el = document.getElementById('currentPeriodLabel');
    if (el) {
        el.textContent = `${monthsTr[AppState.selectedMonth - 1]} ${AppState.selectedYear}`;
    }
}

// ==================== 1. SEKME: ANA SAYFA MANTIĞI ====================
function renderHomeTab() {
    // 1. Özet Sayılarını Hesapla (Seçili ay ve yıl için)
    const analytics = calculateMonthlyAnalytics(AppState.transactions, AppState.selectedYear, AppState.selectedMonth);

    document.getElementById('homeTotalIncome').textContent = formatCurrency(analytics.totalIncome);
    document.getElementById('homeTotalExpense').textContent = formatCurrency(analytics.totalExpense);
    document.getElementById('homeTotalPaid').textContent = formatCurrency(analytics.totalPaidExpenses);
    document.getElementById('homeTotalUnpaid').textContent = formatCurrency(analytics.totalUnpaidExpenses);

    const netBalEl = document.getElementById('homeNetBalance');
    netBalEl.textContent = formatCurrency(analytics.netSavings);
    netBalEl.style.color = analytics.netSavings >= 0 ? 'var(--primary)' : 'var(--danger)';

    const paidCount = analytics.monthlyTx.filter(t => t.type !== 'income' && t.isPaid).length;
    const unpaidCount = analytics.monthlyTx.filter(t => t.type !== 'income' && !t.isPaid).length;

    document.getElementById('homePaidCount').textContent = `${paidCount} ödeme yapıldı`;
    document.getElementById('homeUnpaidCount').textContent = `${unpaidCount} ödeme bekliyor`;

    // 2. Gider Kalemleri Izgarası
    const homeCatGrid = document.getElementById('homeCategoryGrid');
    const expensesBadge = document.getElementById('expensesBadge');
    const monthlyExpenses = analytics.monthlyTx.filter(t => t.type !== 'income');

    if (expensesBadge) {
        expensesBadge.textContent = `${monthlyExpenses.length} Kalem • ${formatCurrency(analytics.totalExpense)}`;
    }

    if (homeCatGrid) {
        homeCatGrid.innerHTML = '';
        const mainCategories = ['su', 'elektrik', 'internet', 'dogalgaz', 'telefon', 'banka', 'taksit'];

        mainCategories.forEach(catKey => {
            const meta = CATEGORY_META[catKey];
            const catTxList = monthlyExpenses.filter(t => t.category === catKey);

            if (catKey === 'taksit') {
                if (catTxList.length === 0) {
                    homeCatGrid.appendChild(createEmptyCategoryCard(catKey, meta));
                } else {
                    catTxList.forEach(tx => {
                        homeCatGrid.appendChild(createHomeTransactionCard(tx, meta, true));
                    });
                }
            } else if (catKey === 'banka') {
                if (catTxList.length === 0) {
                    homeCatGrid.appendChild(createEmptyCategoryCard(catKey, meta));
                } else {
                    catTxList.forEach(tx => {
                        homeCatGrid.appendChild(createHomeTransactionCard(tx, meta, false));
                    });
                }
            } else {
                if (catTxList.length === 0) {
                    homeCatGrid.appendChild(createEmptyCategoryCard(catKey, meta));
                } else {
                    catTxList.forEach(tx => {
                        homeCatGrid.appendChild(createHomeTransactionCard(tx, meta, false));
                    });
                }
            }
        });

        // Diğer Harcamalar
        const otherList = monthlyExpenses.filter(t => t.category === 'diger');
        otherList.forEach(tx => {
            homeCatGrid.appendChild(createHomeTransactionCard(tx, CATEGORY_META['diger'], false));
        });
    }

    // 3. Gelir Kalemleri Izgarası
    const homeIncomeGrid = document.getElementById('homeIncomeGrid');
    const incomesBadge = document.getElementById('incomesBadge');
    const monthlyIncomes = analytics.monthlyTx.filter(t => t.type === 'income');

    if (incomesBadge) {
        incomesBadge.textContent = `${monthlyIncomes.length} Gelir • ${formatCurrency(analytics.totalIncome)}`;
    }

    if (homeIncomeGrid) {
        homeIncomeGrid.innerHTML = '';
        if (monthlyIncomes.length === 0) {
            homeIncomeGrid.appendChild(createEmptyIncomeCard());
        } else {
            monthlyIncomes.forEach(tx => {
                homeIncomeGrid.appendChild(createHomeIncomeCard(tx));
            });
        }
    }

    // 4. Son Yapılan Ödemeler Bölümü
    const homeRecentList = document.getElementById('homeRecentPaymentsList');
    const recentBadge = document.getElementById('recentPaymentsBadge');
    const paidExpenses = analytics.monthlyTx.filter(t => t.type !== 'income' && t.isPaid);

    // En son ödenen en üstte olacak şekilde sırala (paidDate veya dueDate)
    paidExpenses.sort((a, b) => new Date(b.paidDate || b.dueDate || 0) - new Date(a.paidDate || a.dueDate || 0));

    if (recentBadge) {
        recentBadge.textContent = `${paidExpenses.length} Ödeme • ${formatCurrency(analytics.totalPaidExpenses)}`;
    }

    if (homeRecentList) {
        homeRecentList.innerHTML = '';
        if (paidExpenses.length === 0) {
            homeRecentList.innerHTML = `
                <div class="empty-state" style="padding: 24px 16px; border-radius: 14px; border: 1px dashed var(--border-color); grid-column: 1 / -1; width: 100%;">
                    <div class="empty-state-icon" style="font-size: 1.8rem;">🎉</div>
                    <div class="empty-state-title" style="font-size: 0.95rem;">Tamamlanan Ödeme Yok</div>
                    <div class="empty-state-desc" style="font-size: 0.8rem;">Bu dönem için henüz "Ödendi" olarak işaretlenmiş fatura veya taksit bulunmuyor.</div>
                </div>
            `;
        } else {
            paidExpenses.forEach(tx => {
                const meta = CATEGORY_META[tx.category] || CATEGORY_META['diger'];
                homeRecentList.appendChild(createHomeRecentPaidCard(tx, meta));
            });
        }
    }
}

function createHomeRecentPaidCard(tx, meta) {
    const card = document.createElement('div');
    card.className = 'home-cat-card income-card';
    card.style.borderLeft = '4px solid var(--success)';

    let displayTitle = tx.title;
    if (tx.category === 'taksit' && tx.installmentTotal) {
        displayTitle = `${tx.title} (${tx.installmentCurrent || 1}/${tx.installmentTotal})`;
    }

    const payDateStr = tx.paidDate ? formatDateTR(tx.paidDate) : formatDateTR(tx.dueDate);

    card.innerHTML = `
        <div class="cat-info-group">
            <div class="cat-emoji-bubble" style="background: rgba(16, 185, 129, 0.12); color: var(--success); font-size: 1.15rem;">
                ${meta.emoji}
            </div>
            <div class="cat-text-group" style="min-width: 0;">
                <span class="cat-name" style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${displayTitle}</span>
                <span class="cat-status-text" style="display: flex; align-items: center; gap: 4px; margin-top: 2px;">
                    <i data-lucide="check-circle" style="width: 12px; height: 12px; color: var(--success); flex-shrink: 0;"></i>
                    <span>Ödendi: ${payDateStr}</span>
                    ${tx.receiptImage ? `<span class="receipt-tag" style="padding: 1px 4px; font-size: 0.62rem;"><i data-lucide="paperclip" style="width: 10px; height: 10px;"></i> Dekont</span>` : ''}
                </span>
            </div>
        </div>
        <div class="cat-amount-group">
            <span class="cat-amount" style="color: var(--success);">₺${Number(tx.amount).toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</span>
            <span class="status-pill status-paid" style="margin-top: 3px; font-size: 0.65rem;">
                <i data-lucide="check" style="width: 11px; height: 11px;"></i>
                Ödendi
            </span>
        </div>
    `;

    card.addEventListener('click', () => {
        openDetailModal(tx);
    });

    return card;
}

function createHomeTransactionCard(tx, meta, isInstallment) {
    const card = document.createElement('div');
    card.className = 'home-cat-card';

    // Durum Belirteci (Ödendi, Ödenmedi, Yaklaşan)
    const statusObj = getDueStatus(tx.dueDate, tx.isPaid);

    let displayTitle = tx.title;
    let subtitleText = `Son Ödeme: ${formatDateTR(tx.dueDate)}`;

    if (isInstallment && tx.installmentTotal) {
        subtitleText = `Taksit: ${tx.installmentCurrent || 1} / ${tx.installmentTotal} • Son Ödeme: ${formatDateTR(tx.dueDate)}`;
        if (tx.installmentTitle) {
            displayTitle = `${tx.title} (${tx.installmentTitle})`;
        }
    }

    card.innerHTML = `
        <div class="cat-info-group">
            <div class="cat-emoji-bubble" style="background: ${meta.color}15; color: ${meta.color};">
                ${meta.emoji}
            </div>
            <div class="cat-text-group">
                <span class="cat-name">${displayTitle}</span>
                <span class="cat-status-text">${subtitleText}</span>
            </div>
        </div>
        <div class="cat-amount-group">
            <span class="cat-amount">₺${Number(tx.amount).toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</span>
            <span class="status-pill ${statusObj.badgeClass}">
                <i data-lucide="${statusObj.icon}" style="width: 12px; height: 12px;"></i>
                ${statusObj.text}
            </span>
        </div>
    `;

    // Ana ekranda tıklanılan her ödeme için açılabilir pencere (Popup Modal)
    card.addEventListener('click', () => {
        openDetailModal(tx);
    });

    return card;
}

function createEmptyCategoryCard(catKey, meta) {
    const card = document.createElement('div');
    card.className = 'home-cat-card';
    card.style.opacity = '0.75';

    card.innerHTML = `
        <div class="cat-info-group">
            <div class="cat-emoji-bubble" style="background: ${meta.color}15; color: ${meta.color};">
                ${meta.emoji}
            </div>
            <div class="cat-text-group">
                <span class="cat-name">${meta.name}</span>
                <span class="cat-status-text">Bu ay için kayıt eklenmedi</span>
            </div>
        </div>
        <div class="cat-amount-group">
            <span class="cat-amount" style="color: var(--text-muted);">₺0,00</span>
            <span class="status-pill" style="background: var(--bg-card-hover); color: var(--text-muted);">
                <i data-lucide="plus" style="width: 12px; height: 12px;"></i> Ekle
            </span>
        </div>
    `;

    // Tıklanınca hemen bu kategoriye ait hızlı kayıt ekleme modalını aç
    card.addEventListener('click', () => {
        openRecordModalForCategory(catKey);
    });

    return card;
}

function createHomeIncomeCard(tx) {
    const card = document.createElement('div');
    card.className = 'home-cat-card income-card';

    card.innerHTML = `
        <div class="cat-info-group">
            <div class="cat-emoji-bubble" style="background: rgba(16, 185, 129, 0.15); color: #10b981;">
                💰
            </div>
            <div class="cat-text-group">
                <span class="cat-name">${tx.title}</span>
                <span class="cat-status-text">Tarih: ${formatDateTR(tx.dueDate)} ${tx.notes ? '• ' + tx.notes : ''}</span>
            </div>
        </div>
        <div class="cat-amount-group">
            <span class="cat-amount" style="color: #10b981;">+₺${Number(tx.amount).toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</span>
            <span class="status-pill status-paid">
                <i data-lucide="check" style="width: 12px; height: 12px;"></i> Gelir
            </span>
        </div>
    `;

    card.addEventListener('click', () => {
        openDetailModal(tx);
    });

    return card;
}

function createEmptyIncomeCard() {
    const card = document.createElement('div');
    card.className = 'home-cat-card';
    card.style.opacity = '0.8';

    card.innerHTML = `
        <div class="cat-info-group">
            <div class="cat-emoji-bubble" style="background: rgba(16, 185, 129, 0.15); color: #10b981;">
                💰
            </div>
            <div class="cat-text-group">
                <span class="cat-name">Gelir Kaydı Bulunamadı</span>
                <span class="cat-status-text">Bu ay için henüz gelir eklenmedi</span>
            </div>
        </div>
        <div class="cat-amount-group">
            <span class="cat-amount" style="color: var(--text-muted);">₺0,00</span>
            <span class="status-pill" style="background: var(--bg-card-hover); color: var(--primary);">
                <i data-lucide="plus" style="width: 12px; height: 12px;"></i> Gelir Ekle
            </span>
        </div>
    `;

    card.addEventListener('click', () => {
        openRecordModalForIncome();
    });

    return card;
}

function openRecordModalForIncome() {
    openRecordModal();
    const formType = document.getElementById('formType');
    const formCategory = document.getElementById('formCategory');
    const formTitle = document.getElementById('formTitle');
    const formIsPaid = document.getElementById('formIsPaid');
    if (formType) formType.value = 'income';
    if (formCategory) formCategory.value = 'gelir';
    if (formTitle) formTitle.value = 'Aylık Maaş Geliri';
    if (formIsPaid) formIsPaid.value = 'true';
}

// ==================== 2. SEKME: KAYITLAR MANTIĞI ====================
function renderRecordsTab() {
    const container = document.getElementById('recordsListContainer');
    if (!container) return;

    container.innerHTML = '';

    const monthsTr = [
        'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
        'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'
    ];

    const recordsSubtitle = document.getElementById('recordsPeriodSubtitle');
    if (recordsSubtitle) {
        if (AppState.recordsMonthFilter === 'all') {
            recordsSubtitle.textContent = `${AppState.selectedYear} yılına ait tüm kayıtlar`;
        } else {
            const mIdx = (parseInt(AppState.recordsMonthFilter, 10) || AppState.selectedMonth) - 1;
            recordsSubtitle.textContent = `${monthsTr[mIdx] || ''} ${AppState.selectedYear} dönemine ait kayıtlar`;
        }
    }

    // Arama ve Filtreleme
    let filtered = AppState.transactions.filter(tx => {
        // Tarih / Ay-Yıl Filtresi (Geçmiş ay verileri geçmiş ayda kalır, yeni aya karışmaz)
        if (AppState.recordsMonthFilter !== 'all') {
            if (!tx.dueDate) return false;
            const parts = tx.dueDate.split('-');
            const txYear = parts[0];
            const txMonth = parts[1];
            const targetYear = String(AppState.selectedYear);
            const targetMonth = String(AppState.recordsMonthFilter || AppState.selectedMonth).padStart(2, '0');
            if (txYear !== targetYear || txMonth !== targetMonth) return false;
        } else if (tx.dueDate) {
            const parts = tx.dueDate.split('-');
            if (parts[0] !== String(AppState.selectedYear)) return false;
        } else {
            return false;
        }

        // Arama sorgusu
        if (AppState.searchQuery) {
            const q = AppState.searchQuery.toLowerCase();
            const matchTitle = (tx.title || '').toLowerCase().includes(q);
            const matchInst = (tx.installmentTitle || '').toLowerCase().includes(q);
            const matchNotes = (tx.notes || '').toLowerCase().includes(q);
            if (!matchTitle && !matchInst && !matchNotes) return false;
        }

        // Sekme Filtresi: all | unpaid | paid | upcoming
        if (AppState.activeFilter === 'paid') return tx.isPaid === true;
        if (AppState.activeFilter === 'unpaid') return tx.isPaid === false;
        if (AppState.activeFilter === 'upcoming') {
            if (tx.isPaid) return false;
            const statusObj = getDueStatus(tx.dueDate, tx.isPaid);
            return statusObj.isDueSoon;
        }

        return true;
    });

    // Tarihe göre sıralama (En yakın tarih üstte)
    filtered.sort((a, b) => new Date(b.dueDate || 0) - new Date(a.dueDate || 0));

    if (filtered.length === 0) {
        const periodText = AppState.recordsMonthFilter === 'all'
            ? `${AppState.selectedYear} yılında`
            : `${monthsTr[(parseInt(AppState.recordsMonthFilter, 10) || AppState.selectedMonth) - 1] || ''} ${AppState.selectedYear} döneminde`;

        container.innerHTML = `
            <div class="empty-state">
                <div class="empty-state-icon">📋</div>
                <div class="empty-state-title">Kayıt Bulunamadı</div>
                <div class="empty-state-desc">${periodText} belirtilen kriterlere uygun fatura, taksit veya gelir kaydı yok.</div>
                <button class="btn-primary" id="btnEmptyAdd">
                    <i data-lucide="plus"></i> Yeni Kayıt Ekle
                </button>
            </div>
        `;
        const btnEmpty = document.getElementById('btnEmptyAdd');
        if (btnEmpty) btnEmpty.addEventListener('click', () => openRecordModal());
        if (window.lucide) lucide.createIcons();
        return;
    }

    filtered.forEach(tx => {
        const card = createRecordListItem(tx);
        container.appendChild(card);
    });
}

function createRecordListItem(tx) {
    const meta = CATEGORY_META[tx.category] || CATEGORY_META['diger'];
    const isIncome = tx.type === 'income';
    const statusObj = getDueStatus(tx.dueDate, tx.isPaid);

    const card = document.createElement('div');
    card.className = 'record-item-card';

    let displayTitle = tx.title;
    if (tx.category === 'taksit' && tx.installmentTotal) {
        displayTitle = `${tx.title} (${tx.installmentCurrent || 1}/${tx.installmentTotal})`;
    }

    card.innerHTML = `
        <div class="record-left">
            <div class="record-checkbox-wrap" title="${tx.isPaid ? 'Ödenmedi Yap' : 'Ödendi Yap'}">
                <div class="custom-checkbox ${tx.isPaid ? 'checked' : ''}">
                    ${tx.isPaid ? '<i data-lucide="check" style="width: 14px; height: 14px;"></i>' : ''}
                </div>
            </div>
            <div class="cat-emoji-bubble" style="width: 36px; height: 36px; font-size: 1.1rem; background: ${meta.color}15; color: ${meta.color};">
                ${meta.emoji}
            </div>
            <div class="record-content">
                <div class="record-title-row">
                    <span class="record-title" title="${displayTitle}">${displayTitle}</span>
                    ${tx.receiptImage ? `<span class="receipt-tag" title="Dekontu Görüntüle"><i data-lucide="paperclip" style="width: 11px; height: 11px;"></i> Dekont</span>` : ''}
                </div>
                <div class="record-meta">
                    <span class="record-cat-name">${meta.name}</span>
                    <span>•</span>
                    <span class="record-date">${formatDateTR(tx.dueDate)}</span>
                </div>
            </div>
        </div>

        <div class="record-right">
            <div class="record-amount-col">
                <div class="record-amount" style="color: ${isIncome ? 'var(--success)' : 'var(--text-main)'};">
                    ${isIncome ? '+' : '-'}₺${Number(tx.amount).toLocaleString('tr-TR', { minimumFractionDigits: 2 })}
                </div>
                <span class="status-pill ${statusObj.badgeClass}">
                    <i data-lucide="${statusObj.icon}" style="width: 11px; height: 11px;"></i>
                    ${statusObj.text}
                </span>
            </div>
            <div class="record-actions">
                <button class="action-btn-sm edit-record-btn" title="Düzenle">
                    <i data-lucide="edit-3" style="width: 15px; height: 15px;"></i>
                </button>
                <button class="action-btn-sm delete-btn delete-record-btn" title="Sil">
                    <i data-lucide="trash-2" style="width: 15px; height: 15px;"></i>
                </button>
            </div>
        </div>
    `;

    // Checkbox Tıklama -> Hızlı Ödendi / Ödenmedi Değiştirme
    const chk = card.querySelector('.record-checkbox-wrap');
    chk.addEventListener('click', async (e) => {
        e.stopPropagation();
        tx.isPaid = !tx.isPaid;
        tx.paidDate = tx.isPaid ? new Date().toISOString().split('T')[0] : null;
        await DB.saveTransaction(tx);
        await loadData();
        renderAll();
        triggerAutoSync();
    });

    // Dekont Tag'i Tıklandığında Doğrudan Lightbox Açma
    const receiptTag = card.querySelector('.receipt-tag');
    if (receiptTag && tx.receiptImage) {
        receiptTag.addEventListener('click', (e) => {
            e.stopPropagation();
            openLightbox(tx.receiptImage);
        });
    }

    // Düzenle Butonu
    const editBtn = card.querySelector('.edit-record-btn');
    editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openRecordModal(tx);
    });

    // Sil Butonu
    const deleteBtn = card.querySelector('.delete-record-btn');
    deleteBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (confirm(`"${tx.title}" kaydını silmek istediğinize emin misiniz?`)) {
            await DB.deleteTransaction(tx.id);
            await loadData();
            renderAll();
            triggerAutoSync();
        }
    });

    // Kartın Kendisine Tıklanınca Açılır Detay Penceresini Açma
    card.addEventListener('click', () => {
        openDetailModal(tx);
    });

    return card;
}

// ==================== 3. SEKME: ANALİZ MANTIĞI ====================
function updateAnalysisTab() {
    const analytics = calculateMonthlyAnalytics(AppState.transactions, AppState.selectedYear, AppState.selectedMonth);

    const billsEl = document.getElementById('statBillsTotal');
    const instEl = document.getElementById('statInstallmentsTotal');
    const bankEl = document.getElementById('statBankDebtsTotal');

    if (billsEl) billsEl.textContent = formatCurrency(analytics.totalBills);
    if (instEl) instEl.textContent = formatCurrency(analytics.totalInstallments);
    if (bankEl) bankEl.textContent = formatCurrency(analytics.totalBankDebts);

    // Kalemleri Ayrı Ayrı Gruplama ve Açılır/Kapanır İçerikleri Doldurma
    const monthlyExpenses = analytics.monthlyTx.filter(t => t.type !== 'income');
    const billsList = monthlyExpenses.filter(t => BILL_CATEGORIES.includes(t.category));
    const installmentsList = monthlyExpenses.filter(t => t.category === 'taksit');
    const bankList = monthlyExpenses.filter(t => t.category === 'banka');

    const badgeBills = document.getElementById('badgeBillsCount');
    const badgeInst = document.getElementById('badgeInstallmentsCount');
    const badgeBank = document.getElementById('badgeBankCount');

    if (badgeBills) badgeBills.textContent = `${billsList.length} Kalem`;
    if (badgeInst) badgeInst.textContent = `${installmentsList.length} Taksit`;
    if (badgeBank) badgeBank.textContent = `${bankList.length} Borç`;

    populateStatSubList('listStatBills', billsList);
    populateStatSubList('listStatInstallments', installmentsList);
    populateStatSubList('listStatBank', bankList);

    const isDark = document.body.classList.contains('dark');
    renderCharts(analytics, isDark);
}

function populateStatSubList(containerId, list) {
    const container = document.getElementById(containerId);
    if (!container) return;

    container.innerHTML = '';
    if (list.length === 0) {
        container.innerHTML = `<div style="text-align: center; color: var(--text-muted); font-size: 0.76rem; padding: 8px 0;">Bu ay için kayıt bulunmuyor</div>`;
        return;
    }

    list.forEach(tx => {
        const meta = CATEGORY_META[tx.category] || CATEGORY_META['diger'];
        const statusObj = getDueStatus(tx.dueDate, tx.isPaid);
        const item = document.createElement('div');
        item.className = 'stat-sub-item';

        let titleDisplay = tx.title;
        if (tx.category === 'taksit' && tx.installmentTotal) {
            titleDisplay = `${tx.title} (${tx.installmentCurrent || 1}/${tx.installmentTotal})`;
        }

        item.innerHTML = `
            <div class="stat-sub-item-left">
                <span style="font-size: 1rem;">${meta.emoji}</span>
                <div style="min-width: 0;">
                    <div class="stat-sub-title">${titleDisplay}</div>
                    <div style="font-size: 0.68rem; color: var(--text-muted);">${formatDateTR(tx.dueDate)}</div>
                </div>
            </div>
            <div style="text-align: right; display: flex; flex-direction: column; align-items: flex-end;">
                <span class="stat-sub-amount">₺${Number(tx.amount).toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</span>
                <span class="status-pill ${statusObj.badgeClass}" style="font-size: 0.62rem; padding: 1px 6px;">${statusObj.text}</span>
            </div>
        `;

        item.addEventListener('click', (e) => {
            e.stopPropagation();
            openDetailModal(tx);
        });

        container.appendChild(item);
    });
}

function setupYearMonthSelectors() {
    const selectors = [
        { y: document.getElementById('homeYearSelect'), m: document.getElementById('homeMonthSelect') },
        { y: document.getElementById('recordsYearSelect'), m: document.getElementById('recordsMonthSelect'), isRecords: true },
        { y: document.getElementById('analysisYearSelect'), m: document.getElementById('analysisMonthSelect') }
    ];

    // Yılları topla
    const currentYear = new Date().getFullYear();
    const yearsSet = new Set([currentYear - 1, currentYear, currentYear + 1]);

    AppState.transactions.forEach(t => {
        if (t.dueDate) {
            const y = parseInt(t.dueDate.split('-')[0], 10);
            if (!isNaN(y)) yearsSet.add(y);
        }
    });

    const sortedYears = Array.from(yearsSet).sort((a, b) => b - a);

    selectors.forEach(pair => {
        if (pair.y) {
            pair.y.innerHTML = '';
            sortedYears.forEach(y => {
                const opt = document.createElement('option');
                opt.value = y;
                opt.textContent = y;
                if (y === AppState.selectedYear) opt.selected = true;
                pair.y.appendChild(opt);
            });
            pair.y.onchange = (e) => {
                AppState.selectedYear = parseInt(e.target.value, 10);
                syncSelectors();
                renderAll();
            };
        }

        if (pair.m) {
            if (pair.isRecords && AppState.recordsMonthFilter === 'all') {
                pair.m.value = 'all';
            } else {
                pair.m.value = String(AppState.selectedMonth);
            }
            pair.m.onchange = (e) => {
                const val = e.target.value;
                if (pair.isRecords && val === 'all') {
                    AppState.recordsMonthFilter = 'all';
                } else {
                    AppState.selectedMonth = parseInt(val, 10);
                    AppState.recordsMonthFilter = AppState.selectedMonth;
                }
                syncSelectors();
                renderAll();
            };
        }
    });

    function syncSelectors() {
        selectors.forEach(pair => {
            if (pair.y) pair.y.value = String(AppState.selectedYear);
            if (pair.m) {
                if (pair.isRecords && AppState.recordsMonthFilter === 'all') {
                    pair.m.value = 'all';
                } else {
                    pair.m.value = String(AppState.selectedMonth);
                }
            }
        });
    }
}

// ==================== 4. SEKME: AYARLAR MANTIĞI ====================
function setupAccordions() {
    // Ayarlar sekmesindeki standart akordiyonlar
    document.querySelectorAll('.accordion-header').forEach(header => {
        header.addEventListener('click', () => {
            const item = header.parentElement;
            item.classList.toggle('open');
        });
    });

    // Ana Sayfa: Gider Kalemleri Açılır/Kapanır Başlığı
    const headerExpenses = document.getElementById('headerExpenses');
    if (headerExpenses) {
        headerExpenses.addEventListener('click', () => {
            document.getElementById('sectionExpenses')?.classList.toggle('open');
        });
    }

    // Ana Sayfa: Gelir Kalemleri Açılır/Kapanır Başlığı
    const headerIncomes = document.getElementById('headerIncomes');
    if (headerIncomes) {
        headerIncomes.addEventListener('click', () => {
            document.getElementById('sectionIncomes')?.classList.toggle('open');
        });
    }

    // Ana Sayfa: Son Yapılan Ödemeler Açılır/Kapanır Başlığı
    const headerRecentPayments = document.getElementById('headerRecentPayments');
    if (headerRecentPayments) {
        headerRecentPayments.addEventListener('click', () => {
            document.getElementById('sectionRecentPayments')?.classList.toggle('open');
        });
    }

    // Analiz: 3 Grup Kartı Açılır/Kapanır
    const cardStatBills = document.getElementById('cardStatBills');
    const headerStatBills = document.getElementById('headerStatBills');
    if (headerStatBills && cardStatBills) {
        headerStatBills.addEventListener('click', () => {
            cardStatBills.classList.toggle('open');
        });
    }

    const cardStatInstallments = document.getElementById('cardStatInstallments');
    const headerStatInstallments = document.getElementById('headerStatInstallments');
    if (headerStatInstallments && cardStatInstallments) {
        headerStatInstallments.addEventListener('click', () => {
            cardStatInstallments.classList.toggle('open');
        });
    }

    const cardStatBank = document.getElementById('cardStatBank');
    const headerStatBank = document.getElementById('headerStatBank');
    if (headerStatBank && cardStatBank) {
        headerStatBank.addEventListener('click', () => {
            cardStatBank.classList.toggle('open');
        });
    }

    // Koyu Mod Seçimi
    const darkSelect = document.getElementById('settingDarkMode');
    if (darkSelect) {
        darkSelect.addEventListener('change', async (e) => {
            AppState.settings.darkMode = e.target.value;
            applyThemeMode(AppState.settings.darkMode);
            await DB.saveSettings(AppState.settings);
        });
    }

    // Renk Teması Seçimi
    document.querySelectorAll('.theme-dot').forEach(dot => {
        dot.addEventListener('click', async () => {
            const color = dot.getAttribute('data-color');
            AppState.settings.themeColor = color;
            applySettingsToDOM(AppState.settings);
            await DB.saveSettings(AppState.settings);
        });
    });

    // Yazı Stili Seçimi
    const fontSelect = document.getElementById('settingFontFamily');
    if (fontSelect) {
        fontSelect.addEventListener('change', async (e) => {
            AppState.settings.fontFamily = e.target.value;
            applySettingsToDOM(AppState.settings);
            await DB.saveSettings(AppState.settings);
        });
    }

    // JSON Dışa Aktar
    const btnExport = document.getElementById('btnExportJSON');
    if (btnExport) {
        btnExport.addEventListener('click', async () => {
            const json = await DB.exportAllJSON();
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            const now = new Date().toISOString().split('T')[0];
            a.href = url;
            a.download = `gelir-gider-yedek-${now}.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        });
    }

    // JSON İçe Aktar
    const jsonFileInput = document.getElementById('jsonFileInput');
    if (jsonFileInput) {
        jsonFileInput.addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (!file) return;

            const reader = new FileReader();
            reader.onload = async (ev) => {
                try {
                    await DB.importAllJSON(ev.target.result);
                    await initSettings();
                    await loadData();
                    setupYearMonthSelectors();
                    renderAll();
                    alert('Veriler başarıyla içe aktarıldı ve geri yüklendi!');
                } catch (err) {
                    alert('Hata: JSON dosyası okunamadı veya biçim geçersiz! ' + err.message);
                }
            };
            reader.readAsText(file);
            jsonFileInput.value = '';
        });
    }

    // Tüm Verileri Temizle
    const btnClear = document.getElementById('btnClearData');
    if (btnClear) {
        btnClear.addEventListener('click', async () => {
            if (confirm('DİKKAT: Tüm kayıtlarınız ve dekontlarınız silinecektir. Emin misiniz?')) {
                await DB.clearAllData();
                await loadData();
                renderAll();
                alert('Tüm veriler temizlendi.');
            }
        });
    }
}

// ==================== GOOGLE DRIVE & BULUT SENKRONİZASYONU ====================
function triggerAutoSync() {
    if (window.GoogleDrive && GoogleDrive.isSignedIn() && GoogleDrive.isAutoSyncEnabled()) {
        GoogleDrive.syncToDrive()
            .then(res => {
                if (res && res.time) {
                    updateGDriveUIState();
                }
            })
            .catch(err => {
                console.warn('Otomatik senkronizasyon uyarısı:', err);
            });
    }
}

function updateGDriveUIState() {
    if (!window.GoogleDrive) return;
    const isConnected = GoogleDrive.isConnected();
    const user = GoogleDrive.getUserInfo();
    const lastSync = GoogleDrive.getLastSyncTime();
    const isAutoSync = GoogleDrive.isAutoSyncEnabled();

    const loggedOutView = document.getElementById('gdriveLoggedOutView');
    const loggedInView = document.getElementById('gdriveLoggedInView');
    const userName = document.getElementById('gdriveUserName');
    const userEmail = document.getElementById('gdriveUserEmail');
    const userAvatar = document.getElementById('gdriveUserAvatar');
    const avatarFallback = document.getElementById('gdriveAvatarFallback');
    const lastSyncText = document.getElementById('gdriveLastSyncText');
    const toggleAutoSync = document.getElementById('toggleAutoSync');
    const statusSubtitle = document.getElementById('gdriveStatusSubtitle');
    const headerCloudBtn = document.getElementById('btnHeaderCloudSync');

    if (toggleAutoSync) {
        toggleAutoSync.checked = isAutoSync;
    }

    if (isConnected) {
        if (loggedOutView) loggedOutView.style.display = 'none';
        if (loggedInView) loggedInView.style.display = 'block';

        const displayName = (user && user.name) ? user.name : 'Google Kullanıcısı';
        const displayEmail = (user && user.email) ? user.email : 'merinos2k24@gmail.com';

        if (userName) userName.textContent = displayName;
        if (userEmail) userEmail.textContent = displayEmail;

        if (avatarFallback) {
            const firstLetter = (displayName || displayEmail || 'G').trim().charAt(0).toUpperCase();
            avatarFallback.textContent = firstLetter || 'G';
        }

        if (userAvatar) {
            if (user && user.picture) {
                userAvatar.src = user.picture;
                userAvatar.style.display = 'block';
                if (avatarFallback) avatarFallback.style.display = 'none';
                userAvatar.onerror = function () {
                    this.style.display = 'none';
                    if (avatarFallback) avatarFallback.style.display = 'flex';
                };
            } else {
                userAvatar.style.display = 'none';
                if (avatarFallback) avatarFallback.style.display = 'flex';
            }
        }

        if (lastSyncText) {
            lastSyncText.textContent = lastSync ? `Son Yedekleme: ${lastSync}` : 'Son Yedekleme: Henüz yok';
        }
        if (statusSubtitle) {
            statusSubtitle.textContent = `Bağlı: ${displayEmail}`;
            statusSubtitle.style.color = 'var(--primary)';
        }
        if (headerCloudBtn) {
            headerCloudBtn.title = `Buluta Bağlı (${displayEmail}) - Yedeklemek için tıklayın`;
            headerCloudBtn.style.color = 'var(--primary)';
        }
    } else {
        if (loggedOutView) loggedOutView.style.display = 'block';
        if (loggedInView) loggedInView.style.display = 'none';
        if (statusSubtitle) {
            statusSubtitle.textContent = 'Kişisel Google hesabınızla bulut veri senkronizasyonu';
            statusSubtitle.style.color = 'var(--text-muted)';
        }
        if (headerCloudBtn) {
            headerCloudBtn.title = 'Google Drive Senkronizasyonu';
            headerCloudBtn.style.color = 'var(--text-muted)';
        }
    }

    if (window.lucide) {
        lucide.createIcons();
    }
}

function setupGoogleDriveUI() {
    if (!window.GoogleDrive) return;

    const inputClientId = document.getElementById('inputGoogleClientId');
    const btnSaveClientId = document.getElementById('btnSaveGoogleClientId');
    const btnOpenGuide = document.getElementById('btnOpenGDriveGuideModal');
    const guideModal = document.getElementById('gdriveGuideModal');
    const btnCloseGuide = document.getElementById('btnCloseGDriveGuideModal');
    const btnConfirmGuide = document.getElementById('btnConfirmGDriveGuideModal');
    const btnSignIn = document.getElementById('btnGoogleSignIn');
    const btnSignOut = document.getElementById('btnGoogleSignOut');
    const btnSync = document.getElementById('btnSyncToDrive');
    const btnRestore = document.getElementById('btnRestoreFromDrive');
    const toggleAutoSync = document.getElementById('toggleAutoSync');
    const headerCloudBtn = document.getElementById('btnHeaderCloudSync');

    // Kayıtlı Client ID'yi kutuya koy
    if (inputClientId) {
        inputClientId.value = GoogleDrive.getClientId();
    }

    // Client ID Kaydet
    if (btnSaveClientId && inputClientId) {
        btnSaveClientId.addEventListener('click', () => {
            const val = inputClientId.value.trim();
            if (!val) {
                alert('Lütfen geçerli bir Google OAuth Client ID giriniz.');
                return;
            }
            GoogleDrive.setClientId(val);
            alert('Google Client ID başarıyla kaydedildi! Şimdi Google ile Giriş Yapabilirsiniz.');
        });
    }

    // Rehber Modalı Aç/Kapat
    if (btnOpenGuide && guideModal) {
        btnOpenGuide.addEventListener('click', () => guideModal.classList.add('active'));
    }
    if (btnCloseGuide && guideModal) {
        btnCloseGuide.addEventListener('click', () => guideModal.classList.remove('active'));
    }
    if (btnConfirmGuide && guideModal) {
        btnConfirmGuide.addEventListener('click', () => guideModal.classList.remove('active'));
    }

    // Google ile Giriş Yap
    if (btnSignIn) {
        btnSignIn.addEventListener('click', async () => {
            const clientId = GoogleDrive.getClientId();
            if (!clientId) {
                alert('Lütfen önce yukarıdaki alana Google OAuth Client ID bilginizi girip "Kaydet"e basınız!\n\n(Rehbere tıklayarak 2 dakikada ücretsiz nasıl alacağınızı görebilirsiniz)');
                inputClientId?.focus();
                return;
            }

            try {
                btnSignIn.disabled = true;
                btnSignIn.textContent = 'Giriş yapılıyor...';
                const user = await GoogleDrive.signIn();
                updateGDriveUIState();
                const welcomeName = (user && user.name) ? `, ${user.name}` : '';
                alert(`✓ Hoş geldiniz${welcomeName}! Google hesabınızla başarıyla oturum açıldı ve 15 GB bulut yedekleme aktif.`);
            } catch (err) {
                console.error('Giriş hatası:', err);
                alert('Google ile giriş yapılamadı: ' + (err.message || err));
            } finally {
                btnSignIn.disabled = false;
                btnSignIn.innerHTML = `
                    <svg width="18" height="18" viewBox="0 0 24 24" style="margin-right: 8px;">
                        <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"/>
                        <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z"/>
                        <path fill="#FBBC05" d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.99 0 12s.45 3.82 1.25 5.42l4.03-3.15z"/>
                        <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"/>
                    </svg>
                    <span>Google ile Giriş Yap</span>
                `;
            }
        });
    }

    // Google Çıkış Yap
    if (btnSignOut) {
        btnSignOut.addEventListener('click', () => {
            if (confirm('Google oturumunu kapatmak istediğinize emin misiniz? Otomatik bulut yedekleme durdurulacaktır.')) {
                GoogleDrive.signOut();
                updateGDriveUIState();
                alert('Google oturumu başarıyla kapatıldı.');
            }
        });
    }

    // Otomatik Senkronizasyon Değişimi
    if (toggleAutoSync) {
        toggleAutoSync.addEventListener('change', (e) => {
            GoogleDrive.setAutoSync(e.target.checked);
        });
    }

    // Şimdi Yedekle
    if (btnSync) {
        btnSync.addEventListener('click', async () => {
            try {
                btnSync.disabled = true;
                btnSync.innerHTML = '<i data-lucide="loader-2"></i> Drive\'a Yedekleniyor...';
                if (window.lucide) lucide.createIcons();

                await GoogleDrive.syncToDrive();
                updateGDriveUIState();
                alert('✓ Harika! Tüm verileriniz ve dekontlarınız Google Drive\'daki "Gelir-Gider Defteri Yedekleri" klasörüne başarıyla yüklendi!');
            } catch (err) {
                console.error('Yedekleme hatası:', err);
                alert('Yedekleme sırasında hata oluştu: ' + (err.message || err));
            } finally {
                btnSync.disabled = false;
                btnSync.innerHTML = '<i data-lucide="cloud-upload"></i> Verileri Şimdi Drive\'a Yedekle';
                if (window.lucide) lucide.createIcons();
            }
        });
    }

    // Drive'dan Geri Yükle
    if (btnRestore) {
        btnRestore.addEventListener('click', async () => {
            if (!confirm('DİKKAT: Google Drive\'daki en güncel yedek indirilecek ve mevcut cihazınızdaki kayıtlar güncellenecektir. Onaylıyor musunuz?')) {
                return;
            }

            try {
                btnRestore.disabled = true;
                btnRestore.innerHTML = '<i data-lucide="loader-2"></i> Drive\'dan İndiriliyor...';
                if (window.lucide) lucide.createIcons();

                await GoogleDrive.restoreFromDrive();
                await initSettings();
                await loadData();
                setupYearMonthSelectors();
                renderAll();
                updateGDriveUIState();
                alert('✓ Başarılı! Google Drive\'daki yedek verileriniz yerel veritabanına aktarıldı ve uygulama güncellendi.');
            } catch (err) {
                console.error('Geri yükleme hatası:', err);
                alert('Geri yükleme hatası: ' + (err.message || err));
            } finally {
                btnRestore.disabled = false;
                btnRestore.innerHTML = '<i data-lucide="cloud-download"></i> Drive\'daki Yedekten Geri Yükle';
                if (window.lucide) lucide.createIcons();
            }
        });
    }

    // Header Bulut Butonu
    if (headerCloudBtn) {
        headerCloudBtn.addEventListener('click', async () => {
            if (GoogleDrive.isSignedIn()) {
                try {
                    headerCloudBtn.style.opacity = '0.5';
                    await GoogleDrive.syncToDrive();
                    updateGDriveUIState();
                    alert('✓ Google Drive senkronizasyonu tamamlandı!');
                } catch (e) {
                    alert('Senkronizasyon hatası: ' + e.message);
                } finally {
                    headerCloudBtn.style.opacity = '1';
                }
            } else {
                // Ayarlar sekmesine geç ve Google Drive akordiyonunu aç
                switchTab('tab-settings');
                const gdriveAccordion = document.getElementById('accordionGoogleDrive');
                if (gdriveAccordion && !gdriveAccordion.classList.contains('open')) {
                    gdriveAccordion.classList.add('open');
                }
                gdriveAccordion?.scrollIntoView({ behavior: 'smooth' });
            }
        });
    }

    // Başlangıç durumunu uygula
    updateGDriveUIState();
}

// ==================== NAVİGASYON & ETKİLEŞİM ====================
function setupNavigation() {
    const navItems = document.querySelectorAll('.nav-item');
    navItems.forEach(item => {
        item.addEventListener('click', () => {
            const targetTab = item.getAttribute('data-tab');
            switchTab(targetTab);
        });
    });
}

function switchTab(tabId) {
    AppState.activeTab = tabId;

    document.querySelectorAll('.tab-pane').forEach(pane => {
        pane.classList.toggle('active', pane.id === tabId);
    });

    document.querySelectorAll('.nav-item').forEach(item => {
        item.classList.toggle('active', item.getAttribute('data-tab') === tabId);
    });

    // Sayfa değiştirildiğinde anında en yukarı kaydır (mobil zıplamayı ve alt bar kaymasını önler)
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });

    // Analiz, Asistan ve Ayarlar sekmesinde FAB (+) butonunu gizle, diğerlerinde göster
    const fab = document.getElementById('fabAddBtn');
    if (fab) {
        fab.style.display = (tabId === 'tab-settings' || tabId === 'tab-analysis' || tabId === 'tab-assistant') ? 'none' : 'flex';
    }

    // Üst başlıktaki Hızlı Kayıt Ekle (+) butonunu da Analiz ve Ayarlar sekmesinde gizle
    const btnQuickAdd = document.getElementById('btnQuickAdd');
    if (btnQuickAdd) {
        btnQuickAdd.style.display = (tabId === 'tab-settings' || tabId === 'tab-analysis') ? 'none' : 'flex';
    }

    if (tabId === 'tab-analysis') {
        updateAnalysisTab();
    } else if (tabId === 'tab-records') {
        renderRecordsTab();
    } else if (tabId === 'tab-home') {
        renderHomeTab();
    } else if (tabId === 'tab-assistant') {
        if (window.Assistant && typeof window.Assistant.onTabOpen === 'function') {
            window.Assistant.onTabOpen();
        }
    } else if (tabId === 'tab-settings') {
        updateGDriveUIState();
    }

    if (window.lucide) {
        lucide.createIcons();
    }
}

function setupEventListeners() {
    // Hızlı Ekle Butonları
    const fab = document.getElementById('fabAddBtn');
    if (fab) fab.addEventListener('click', () => openRecordModal());

    const quickAdd = document.getElementById('btnQuickAdd');
    if (quickAdd) quickAdd.addEventListener('click', () => openRecordModal());

    // Üst Koyu Mod Butonu
    const btnThemeToggle = document.getElementById('btnThemeToggle');
    if (btnThemeToggle) {
        btnThemeToggle.addEventListener('click', async () => {
            const isDark = document.body.classList.contains('dark');
            const newMode = isDark ? 'light' : 'dark';
            AppState.settings.darkMode = newMode;
            applyThemeMode(newMode);
            const darkSelect = document.getElementById('settingDarkMode');
            if (darkSelect) darkSelect.value = newMode;
            await DB.saveSettings(AppState.settings);
        });
    }

    // Arama Çubuğu (Kayıtlar)
    const searchInput = document.getElementById('recordsSearchInput');
    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            AppState.searchQuery = e.target.value.trim();
            renderRecordsTab();
        });
    }

    // Filtre Butonları (Tümü, Ödenen, Ödenmeyen, Yaklaşan)
    document.querySelectorAll('.filter-pill-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.filter-pill-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            AppState.activeFilter = btn.getAttribute('data-filter');
            renderRecordsTab();
        });
    });

    // Dekont Tam Ekran Lightbox Kapatma
    const lightboxModal = document.getElementById('lightboxModal');
    const btnCloseLightbox = document.getElementById('btnCloseLightbox');
    if (lightboxModal && btnCloseLightbox) {
        btnCloseLightbox.addEventListener('click', () => lightboxModal.classList.remove('active'));
        lightboxModal.addEventListener('click', (e) => {
            if (e.target === lightboxModal) lightboxModal.classList.remove('active');
        });
    }
}

// ==================== MODALLARIN YÖNETİMİ ====================
function setupModals() {
    // 1. Kayıt Modalı Elemanları
    const recordModal = document.getElementById('recordModal');
    const btnCloseRecordModal = document.getElementById('btnCloseRecordModal');
    const btnCancelRecordModal = document.getElementById('btnCancelRecordModal');
    const btnSaveRecord = document.getElementById('btnSaveRecord');

    const formCategory = document.getElementById('formCategory');
    const installmentFields = document.getElementById('installmentFields');
    const formReceiptInput = document.getElementById('formReceiptInput');
    const receiptUploadBox = document.getElementById('receiptUploadBox');
    const btnRemoveReceipt = document.getElementById('btnRemoveReceipt');

    if (btnCloseRecordModal) btnCloseRecordModal.addEventListener('click', closeRecordModal);
    if (btnCancelRecordModal) btnCancelRecordModal.addEventListener('click', closeRecordModal);

    // Kategori değişince taksit alanlarını aç/kapat
    if (formCategory && installmentFields) {
        formCategory.addEventListener('change', () => {
            const isInstallment = formCategory.value === 'taksit';
            installmentFields.style.display = isInstallment ? 'block' : 'none';
        });
    }

    // Dekont Yükleme Kutusuna Tıklama
    if (receiptUploadBox && formReceiptInput) {
        receiptUploadBox.addEventListener('click', (e) => {
            if (e.target.closest('#btnRemoveReceipt')) return;
            formReceiptInput.click();
        });

        formReceiptInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;

            // Görseli Base64'e dönüştür ve önizle
            const reader = new FileReader();
            reader.onload = (ev) => {
                AppState.tempReceiptDataUrl = ev.target.result;
                displayReceiptPreview(AppState.tempReceiptDataUrl);
            };
            reader.readAsDataURL(file);
        });
    }

    // Dekont Silme Butonu
    if (btnRemoveReceipt) {
        btnRemoveReceipt.addEventListener('click', (e) => {
            e.stopPropagation();
            AppState.tempReceiptDataUrl = null;
            displayReceiptPreview(null);
            if (formReceiptInput) formReceiptInput.value = '';
        });
    }

    // Kayıt Kaydet Butonu
    if (btnSaveRecord) {
        btnSaveRecord.addEventListener('click', async () => {
            const id = document.getElementById('recordId').value || null;
            const type = document.getElementById('formType').value;
            const category = document.getElementById('formCategory').value;
            const title = document.getElementById('formTitle').value.trim();
            const amount = parseFloat(document.getElementById('formAmount').value);
            const dueDate = document.getElementById('formDueDate').value;
            const isPaid = document.getElementById('formIsPaid').value === 'true';
            const notes = document.getElementById('formNotes').value.trim();

            if (!title) {
                alert('Lütfen kayıt başlığını giriniz!');
                return;
            }
            if (isNaN(amount) || amount <= 0) {
                alert('Lütfen geçerli bir tutar giriniz!');
                return;
            }
            if (!dueDate) {
                alert('Lütfen bir tarih seçiniz!');
                return;
            }

            const item = {
                id: id,
                type: type,
                category: category,
                title: title,
                amount: amount,
                dueDate: dueDate,
                isPaid: isPaid,
                paidDate: isPaid ? (dueDate || new Date().toISOString().split('T')[0]) : null,
                notes: notes,
                receiptImage: AppState.tempReceiptDataUrl
            };

            if (category === 'taksit') {
                item.installmentTitle = document.getElementById('formInstallmentTitle').value.trim();
                item.installmentCurrent = parseInt(document.getElementById('formInstallmentCurrent').value, 10) || 1;
                item.installmentTotal = parseInt(document.getElementById('formInstallmentTotal').value, 10) || 1;
            }

            await DB.saveTransaction(item);
            closeRecordModal();
            await loadData();
            setupYearMonthSelectors();
            renderAll();
            triggerAutoSync();
        });
    }

    // 2. Detay Modalı Elemanları
    const detailModal = document.getElementById('detailModal');
    const btnCloseDetailModal = document.getElementById('btnCloseDetailModal');
    const btnTogglePayStatus = document.getElementById('btnTogglePayStatus');
    const btnGoToRecord = document.getElementById('btnGoToRecord');
    const btnDeleteDetailRecord = document.getElementById('btnDeleteDetailRecord');

    if (btnCloseDetailModal) btnCloseDetailModal.addEventListener('click', closeDetailModal);

    if (btnTogglePayStatus) {
        btnTogglePayStatus.addEventListener('click', async () => {
            if (!AppState.currentDetailTx) return;
            AppState.currentDetailTx.isPaid = !AppState.currentDetailTx.isPaid;
            AppState.currentDetailTx.paidDate = AppState.currentDetailTx.isPaid ? new Date().toISOString().split('T')[0] : null;
            await DB.saveTransaction(AppState.currentDetailTx);
            await loadData();
            openDetailModal(AppState.currentDetailTx); // Güncel haliyle tekrar aç
            renderAll();
            triggerAutoSync();
        });
    }

    if (btnGoToRecord) {
        btnGoToRecord.addEventListener('click', () => {
            const tx = AppState.currentDetailTx;
            closeDetailModal();
            switchTab('tab-records');
            openRecordModal(tx);
        });
    }

    if (btnDeleteDetailRecord) {
        btnDeleteDetailRecord.addEventListener('click', async () => {
            if (!AppState.currentDetailTx) return;
            if (confirm(`"${AppState.currentDetailTx.title}" kaydını silmek istediğinize emin misiniz?`)) {
                await DB.deleteTransaction(AppState.currentDetailTx.id);
                closeDetailModal();
                await loadData();
                renderAll();
                triggerAutoSync();
            }
        });
    }
}

function openRecordModal(existingTx = null) {
    const modal = document.getElementById('recordModal');
    const modalTitle = document.getElementById('modalRecordTitle');
    const recordId = document.getElementById('recordId');
    const formType = document.getElementById('formType');
    const formCategory = document.getElementById('formCategory');
    const formTitle = document.getElementById('formTitle');
    const formAmount = document.getElementById('formAmount');
    const formDueDate = document.getElementById('formDueDate');
    const formIsPaid = document.getElementById('formIsPaid');
    const formNotes = document.getElementById('formNotes');
    const installmentFields = document.getElementById('installmentFields');

    // Bugünün tarihi (varsayılan)
    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];

    // Aktif seçili dönem kontrolü (Seçili ay ve yıla uygun varsayılan tarih)
    let defaultDueDate = todayStr;
    const targetYear = AppState.selectedYear;
    const targetMonth = (AppState.recordsMonthFilter !== 'all' ? AppState.recordsMonthFilter : AppState.selectedMonth) || (today.getMonth() + 1);

    if (targetYear !== today.getFullYear() || targetMonth !== (today.getMonth() + 1)) {
        const day = Math.min(today.getDate(), 28);
        const mStr = String(targetMonth).padStart(2, '0');
        const dStr = String(day).padStart(2, '0');
        defaultDueDate = `${targetYear}-${mStr}-${dStr}`;
    }

    if (existingTx) {
        modalTitle.innerHTML = `<i data-lucide="edit"></i> Kaydı Düzenle`;
        recordId.value = existingTx.id;
        formType.value = existingTx.type || 'expense';
        formCategory.value = existingTx.category || 'su';
        formTitle.value = existingTx.title || '';
        formAmount.value = existingTx.amount || '';
        formDueDate.value = existingTx.dueDate || defaultDueDate;
        formIsPaid.value = existingTx.isPaid ? 'true' : 'false';
        formNotes.value = existingTx.notes || '';

        if (existingTx.category === 'taksit') {
            installmentFields.style.display = 'block';
            document.getElementById('formInstallmentTitle').value = existingTx.installmentTitle || '';
            document.getElementById('formInstallmentCurrent').value = existingTx.installmentCurrent || 1;
            document.getElementById('formInstallmentTotal').value = existingTx.installmentTotal || 12;
        } else {
            installmentFields.style.display = 'none';
        }

        AppState.tempReceiptDataUrl = existingTx.receiptImage || null;
    } else {
        modalTitle.innerHTML = `<i data-lucide="plus-circle"></i> Yeni Kayıt Ekle`;
        recordId.value = '';
        formType.value = 'expense';
        formCategory.value = 'su';
        formTitle.value = '';
        formAmount.value = '';
        formDueDate.value = defaultDueDate;
        formIsPaid.value = 'false';
        formNotes.value = '';
        installmentFields.style.display = 'none';
        document.getElementById('formInstallmentTitle').value = '';
        document.getElementById('formInstallmentCurrent').value = 1;
        document.getElementById('formInstallmentTotal').value = 12;
        AppState.tempReceiptDataUrl = null;
    }

    displayReceiptPreview(AppState.tempReceiptDataUrl);
    modal.classList.add('active');
    if (window.lucide) lucide.createIcons();
}

function openRecordModalForCategory(categoryKey) {
    openRecordModal();
    const formCategory = document.getElementById('formCategory');
    const formTitle = document.getElementById('formTitle');
    const installmentFields = document.getElementById('installmentFields');

    if (formCategory) {
        formCategory.value = categoryKey;
        const meta = CATEGORY_META[categoryKey];
        if (meta) {
            formTitle.value = meta.name;
        }
        if (categoryKey === 'taksit') {
            installmentFields.style.display = 'block';
        }
    }
}

function closeRecordModal() {
    const modal = document.getElementById('recordModal');
    modal.classList.remove('active');
}

function displayReceiptPreview(dataUrl) {
    const placeholder = document.getElementById('receiptUploadPlaceholder');
    const container = document.getElementById('receiptPreviewContainer');
    const img = document.getElementById('receiptPreviewImg');

    if (dataUrl) {
        img.src = dataUrl;
        container.style.display = 'block';
        placeholder.style.display = 'none';
    } else {
        img.src = '';
        container.style.display = 'none';
        placeholder.style.display = 'block';
    }
}

// Ana ekranda ve kayıtlarda açılan Detay Modalı
function openDetailModal(tx) {
    AppState.currentDetailTx = tx;
    const modal = document.getElementById('detailModal');
    const meta = CATEGORY_META[tx.category] || CATEGORY_META['diger'];
    const statusObj = getDueStatus(tx.dueDate, tx.isPaid);

    document.getElementById('detailCatEmoji').textContent = meta.emoji;
    document.getElementById('detailTitleText').textContent = tx.title;
    document.getElementById('detailAmount').textContent = `₺${Number(tx.amount).toLocaleString('tr-TR', { minimumFractionDigits: 2 })}`;

    const badge = document.getElementById('detailStatusBadge');
    badge.className = `status-pill ${statusObj.badgeClass}`;
    badge.innerHTML = `<i data-lucide="${statusObj.icon}" style="width: 13px; height: 13px;"></i> ${statusObj.text}`;

    document.getElementById('detailCategory').textContent = meta.name;
    document.getElementById('detailDueDate').textContent = formatDateTR(tx.dueDate);
    document.getElementById('detailNotes').textContent = tx.notes || 'Belirtilmedi';

    // Taksit Satırı
    const instRow = document.getElementById('detailInstallmentRow');
    if (tx.category === 'taksit' && tx.installmentTotal) {
        instRow.style.display = 'flex';
        document.getElementById('detailInstallmentInfo').textContent = `${tx.installmentCurrent || 1} / ${tx.installmentTotal} Taksit (${tx.installmentTitle || tx.title})`;
    } else {
        instRow.style.display = 'none';
    }

    // Dekont Bölümü
    const receiptSec = document.getElementById('detailReceiptSection');
    const receiptImg = document.getElementById('detailReceiptImg');
    if (tx.receiptImage) {
        receiptSec.style.display = 'block';
        receiptImg.src = tx.receiptImage;
        receiptImg.onclick = () => openLightbox(tx.receiptImage);
    } else {
        receiptSec.style.display = 'none';
    }

    // Ödendi Durum Butonu
    const btnToggle = document.getElementById('btnTogglePayStatus');
    const toggleIcon = document.getElementById('detailPayToggleIcon');
    const toggleText = document.getElementById('detailPayToggleText');

    if (tx.isPaid) {
        btnToggle.className = 'btn-secondary';
        toggleIcon.setAttribute('data-lucide', 'rotate-ccw');
        toggleText.textContent = 'Ödenmedi Yap';
    } else {
        btnToggle.className = 'btn-primary';
        toggleIcon.setAttribute('data-lucide', 'check-circle');
        toggleText.textContent = 'Ödendi Olarak İşaretle';
    }

    modal.classList.add('active');
    if (window.lucide) lucide.createIcons();
}

function closeDetailModal() {
    const modal = document.getElementById('detailModal');
    modal.classList.remove('active');
    AppState.currentDetailTx = null;
}

// Dekont Lightbox Açma
function openLightbox(dataUrl) {
    const lightboxModal = document.getElementById('lightboxModal');
    const lightboxImg = document.getElementById('lightboxImg');
    if (lightboxModal && lightboxImg) {
        lightboxImg.src = dataUrl;
        lightboxModal.classList.add('active');
    }
}

// ==================== YARDIMCI FONKSİYONLAR ====================
function formatCurrency(amount) {
    return '₺' + Number(amount || 0).toLocaleString('tr-TR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
}

function formatDateTR(dateString) {
    if (!dateString) return '-';
    const [y, m, d] = dateString.split('-');
    if (!y || !m || !d) return dateString;
    return `${d}.${m}.${y}`;
}

function getDueStatus(dueDateStr, isPaid) {
    if (isPaid) {
        return {
            text: 'Ödendi',
            badgeClass: 'status-paid',
            icon: 'check',
            isDueSoon: false
        };
    }

    if (!dueDateStr) {
        return {
            text: 'Ödenmedi',
            badgeClass: 'status-unpaid',
            icon: 'alert-circle',
            isDueSoon: false
        };
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const [y, m, d] = dueDateStr.split('-');
    const due = new Date(y, m - 1, d);
    due.setHours(0, 0, 0, 0);

    const diffDays = Math.ceil((due - today) / (1000 * 60 * 60 * 24));

    if (diffDays < 0) {
        return {
            text: 'Günü Geçti',
            badgeClass: 'status-unpaid',
            icon: 'alert-octagon',
            isDueSoon: true
        };
    } else if (diffDays <= 4) {
        return {
            text: diffDays === 0 ? 'Bugün Son Gün' : `${diffDays} Gün Kaldı`,
            badgeClass: 'status-due-soon',
            icon: 'clock',
            isDueSoon: true
        };
    } else {
        return {
            text: 'Bekliyor',
            badgeClass: 'status-unpaid',
            icon: 'hourglass',
            isDueSoon: false
        };
    }
}

// Asistan ve dış modüller için güvenli uygulama köprüsü
window.AppBridge = {
    getState: () => AppState,
    CATEGORY_META,
    loadData,
    setupYearMonthSelectors,
    renderAll,
    triggerAutoSync,
    switchTab,
    openRecordModal,
    openDetailModal,
    formatCurrency,
    formatDateTR,
    getDueStatus,
    applySettingsToDOM,
    setPeriod: (year, month) => {
        if (year) AppState.selectedYear = parseInt(year, 10);
        if (month === 'all') {
            AppState.recordsMonthFilter = 'all';
        } else if (month) {
            const m = parseInt(month, 10);
            AppState.selectedMonth = m;
            AppState.recordsMonthFilter = m;
        }
        setupYearMonthSelectors();
        renderAll();
    }
};
})();

