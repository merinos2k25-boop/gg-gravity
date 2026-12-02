/**
 * Aylık Hesap Gelir-Gider Defteri - Dahili Akıllı Asistan Modülü
 * Tamamen çevrimdışı (API/İnternet gerektirmez), yapay zeka tarzı doğal Türkçe komut işleyici.
 * Oluşturan: Hakan Korkmaz (c) 2026
 */
(function () {
    const HISTORY_KEY = 'ggd_assistant_history_v1';
    const MAX_STORED_MESSAGES = 36;

    const MONTHS_TR = [
        'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
        'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'
    ];
    const MONTHS_NORM = [
        'ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran',
        'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik'
    ];

    const AssistantState = {
        messages: [],
        pendingAction: null,
        lastUndo: null,
        isBusy: false,
        initialized: false
    };

    function bridge() {
        return window.AppBridge || null;
    }

    function db() {
        return window.DB || null;
    }

    function escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function normTr(str) {
        if (!str) return '';
        return String(str)
            .replace(/İ/g, 'i')
            .replace(/I/g, 'ı')
            .toLowerCase()
            .replace(/ç/g, 'c')
            .replace(/ğ/g, 'g')
            .replace(/ı/g, 'i')
            .replace(/ö/g, 'o')
            .replace(/ş/g, 's')
            .replace(/ü/g, 'u')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function toTitleCaseTr(str) {
        if (!str) return '';
        return str
            .trim()
            .split(/\s+/)
            .map(w => {
                if (!w) return '';
                const first = w.charAt(0).toLocaleUpperCase('tr-TR');
                const rest = w.slice(1).toLocaleLowerCase('tr-TR');
                return first + rest;
            })
            .join(' ');
    }

    function daysInMonth(year, month1to12) {
        return new Date(year, month1to12, 0).getDate();
    }

    function toIsoDate(year, month1to12, day) {
        const maxD = daysInMonth(year, month1to12);
        const safeDay = Math.max(1, Math.min(day, maxD));
        return `${year}-${String(month1to12).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
    }

    function formatCurrency(val) {
        const b = bridge();
        if (b && b.formatCurrency) return b.formatCurrency(val);
        return `₺${Number(val || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }

    function formatDateTR(iso) {
        const b = bridge();
        if (b && b.formatDateTR) return b.formatDateTR(iso);
        if (!iso) return '-';
        const [y, m, d] = iso.split('-');
        return `${d}.${m}.${y}`;
    }

    function getCategoryMeta(catKey) {
        const b = bridge();
        const map = (b && b.CATEGORY_META) || {};
        return map[catKey] || { name: 'Diğer Harcamalar', emoji: '🏷️', icon: 'tag', color: '#64748b' };
    }

    function getActivePeriod() {
        const b = bridge();
        const st = b ? b.getState() : null;
        const now = new Date();
        return {
            year: (st && st.selectedYear) || now.getFullYear(),
            month: (st && st.selectedMonth) || (now.getMonth() + 1)
        };
    }

    function getTransactions() {
        const b = bridge();
        const st = b ? b.getState() : null;
        return (st && Array.isArray(st.transactions)) ? st.transactions : [];
    }

    function getPeriodTransactions(year, month) {
        const yStr = String(year);
        const mStr = String(month).padStart(2, '0');
        return getTransactions().filter(t => {
            if (!t.dueDate) return false;
            const [y, m] = t.dueDate.split('-');
            return y === yStr && m === mStr;
        });
    }

    function getTimeStr() {
        const now = new Date();
        return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    }

    // ==================== PARSER YARDIMCILARI ====================

    function parseTurkishNumber(numStr, hasBin) {
        if (!numStr) return NaN;
        let clean = String(numStr).trim().replace(/\s+/g, '');

        // 1.250,50 veya 14.500 formatı
        if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(clean)) {
            clean = clean.replace(/\./g, '').replace(',', '.');
        } else if (/^\d+\.\d{3}$/.test(clean) && !hasBin) {
            // 1.500 -> 1500
            clean = clean.replace(/\./g, '');
        } else if (/^\d+,\d{1,2}$/.test(clean)) {
            clean = clean.replace(',', '.');
        } else {
            clean = clean.replace(/,/g, '.');
        }

        let val = parseFloat(clean);
        if (isNaN(val)) return NaN;
        if (hasBin) val *= 1000;
        return Math.round(val * 100) / 100;
    }

    function extractDateInfo(rawText, baseYear, baseMonth) {
        const norm = normTr(rawText);
        const today = new Date();
        const matchedFragments = [];

        let targetYear = baseYear;
        let targetMonth = baseMonth;
        let targetDay = (baseYear === today.getFullYear() && baseMonth === (today.getMonth() + 1))
            ? today.getDate()
            : Math.min(today.getDate(), daysInMonth(baseYear, baseMonth));
        let explicitPeriod = false;

        // 1. YYYY-MM-DD
        const isoMatch = rawText.match(/\b(20\d{2})-(0?[1-9]|1[0-2])-(0?[1-9]|[12]\d|3[01])\b/);
        if (isoMatch) {
            targetYear = parseInt(isoMatch[1], 10);
            targetMonth = parseInt(isoMatch[2], 10);
            targetDay = parseInt(isoMatch[3], 10);
            matchedFragments.push(isoMatch[0]);
            explicitPeriod = true;
            return { dueDate: toIsoDate(targetYear, targetMonth, targetDay), year: targetYear, month: targetMonth, explicitPeriod, matchedFragments };
        }

        // 2. DD.MM.YYYY veya DD/MM/YYYY
        const dmyFull = rawText.match(/\b(0?[1-9]|[12]\d|3[01])[./](0?[1-9]|1[0-2])[./](20\d{2})\b/);
        if (dmyFull) {
            targetDay = parseInt(dmyFull[1], 10);
            targetMonth = parseInt(dmyFull[2], 10);
            targetYear = parseInt(dmyFull[3], 10);
            matchedFragments.push(dmyFull[0]);
            explicitPeriod = true;
            return { dueDate: toIsoDate(targetYear, targetMonth, targetDay), year: targetYear, month: targetMonth, explicitPeriod, matchedFragments };
        }

        // 3. Göreli ay belirteçleri
        if (/\b(gecen ay|onceki ay)\b/.test(norm)) {
            targetMonth -= 1;
            if (targetMonth < 1) { targetMonth = 12; targetYear -= 1; }
            explicitPeriod = true;
            matchedFragments.push('geçen ay', 'gecen ay', 'önceki ay', 'onceki ay');
        } else if (/\b(gelecek ay|onumuzdeki ay|sonraki ay|yeni ay)\b/.test(norm)) {
            targetMonth += 1;
            if (targetMonth > 12) { targetMonth = 1; targetYear += 1; }
            explicitPeriod = true;
            matchedFragments.push('gelecek ay', 'önümüzdeki ay', 'onumuzdeki ay', 'sonraki ay');
        } else if (/\bbu ay\b/.test(norm)) {
            explicitPeriod = false;
        }

        // 4. "<gün> <ay adı> [yıl]" örn: "15 ekim", "5 kasım 2026"
        const monthPattern = MONTHS_NORM.join('|');
        const dayMonthRegex = new RegExp(`\\b(0?[1-9]|[12]\\d|3[01])\\s*(?:\\.\\s*)?(${monthPattern})(?:['’]?(?:a|e|da|de|ta|te|i|u|yi|yu))?(?:\\s+(20\\d{2}))?\\b`, 'i');
        const dmMatch = norm.match(dayMonthRegex);
        if (dmMatch) {
            targetDay = parseInt(dmMatch[1], 10);
            targetMonth = MONTHS_NORM.indexOf(dmMatch[2].toLowerCase()) + 1;
            if (dmMatch[3]) targetYear = parseInt(dmMatch[3], 10);
            explicitPeriod = true;
            matchedFragments.push(dmMatch[0]);
            return { dueDate: toIsoDate(targetYear, targetMonth, targetDay), year: targetYear, month: targetMonth, explicitPeriod, matchedFragments };
        }

        // 5. Yalnızca ay adı ve yıl örn: "ekim 2026", "kasım ayı"
        const monthOnlyRegex = new RegExp(`\\b(${monthPattern})(?:\\s+ayi?)?(?:\\s+(20\\d{2}))?\\b`, 'i');
        const mOnlyMatch = norm.match(monthOnlyRegex);
        if (mOnlyMatch) {
            targetMonth = MONTHS_NORM.indexOf(mOnlyMatch[1].toLowerCase()) + 1;
            if (mOnlyMatch[2]) targetYear = parseInt(mOnlyMatch[2], 10);
            explicitPeriod = true;
        }

        // 6. "ayın 15'i", "ayın 20si", "15. günü"
        const ayinRegex = /\b(?:ay[ıi]n|ay[ıi]n[ıi]n)\s*(0?[1-9]|[12]\d|3[01])(?:['’]?(?:[ıiuü]|s[ıiuü]|y[ıiuü]|[ıi]ne|una|[ıi]nde|unda|na|ne|a|e))?\b/i;
        const ayinMatch = rawText.match(ayinRegex);
        if (ayinMatch) {
            targetDay = parseInt(ayinMatch[1], 10);
            matchedFragments.push(ayinMatch[0]);
            return { dueDate: toIsoDate(targetYear, targetMonth, targetDay), year: targetYear, month: targetMonth, explicitPeriod, matchedFragments };
        }

        // 7. Bugün / Dün / Yarın
        if (/\bbugun\b/.test(norm)) {
            const d = new Date();
            matchedFragments.push('bugün', 'bugun');
            return { dueDate: toIsoDate(d.getFullYear(), d.getMonth() + 1, d.getDate()), year: d.getFullYear(), month: d.getMonth() + 1, explicitPeriod: true, matchedFragments };
        }
        if (/\bdun\b/.test(norm)) {
            const d = new Date();
            d.setDate(d.getDate() - 1);
            matchedFragments.push('dün', 'dun');
            return { dueDate: toIsoDate(d.getFullYear(), d.getMonth() + 1, d.getDate()), year: d.getFullYear(), month: d.getMonth() + 1, explicitPeriod: true, matchedFragments };
        }
        if (/\byarin\b/.test(norm)) {
            const d = new Date();
            d.setDate(d.getDate() + 1);
            matchedFragments.push('yarın', 'yarin');
            return { dueDate: toIsoDate(d.getFullYear(), d.getMonth() + 1, d.getDate()), year: d.getFullYear(), month: d.getMonth() + 1, explicitPeriod: true, matchedFragments };
        }

        return { dueDate: toIsoDate(targetYear, targetMonth, targetDay), year: targetYear, month: targetMonth, explicitPeriod, matchedFragments };
    }

    function extractInstallmentInfo(rawText) {
        const norm = normTr(rawText);
        let isInstallment = false;
        let current = 1;
        let total = 1;
        const matchedFragments = [];

        // "3/12" veya "3 / 12" formatı (tarih değilse)
        const slashMatch = norm.match(/(?:^|\s)(\d{1,2})\s*\/\s*(\d{1,2})(?=\s|$|[,.])/);
        if (slashMatch) {
            const a = parseInt(slashMatch[1], 10);
            const b = parseInt(slashMatch[2], 10);
            if (b >= 2 && b <= 60 && a >= 1 && a <= b) {
                isInstallment = true;
                current = a;
                total = b;
                matchedFragments.push(`${slashMatch[1]}/${slashMatch[2]}`);
            }
        }

        // "12 taksit" veya "6 ay taksit"
        const totalMatch = norm.match(/\b(\d{1,2})\s*(?:ay\s*)?taksit(?:i|li)?\b/);
        if (totalMatch) {
            isInstallment = true;
            const n = parseInt(totalMatch[1], 10);
            if (n >= 2 && n <= 60 && total === 1) total = n;
            matchedFragments.push(totalMatch[0]);
        }

        // "4. taksit" veya "4.taksit"
        const curMatch = norm.match(/\b(\d{1,2})\s*\.\s*taksit\b/);
        if (curMatch) {
            isInstallment = true;
            current = parseInt(curMatch[1], 10);
            if (total < current) total = Math.max(current, 12);
            matchedFragments.push(curMatch[0]);
        }

        if (/\btaksit/.test(norm)) {
            isInstallment = true;
        }

        return { isInstallment, current, total, matchedFragments };
    }

    function extractAmount(rawText, dateInfo, instInfo) {
        // Tarih ve taksit parçalarını geçici olarak temizleyip tutarı arıyoruz ki "15 ekim"deki 15 tutar sanılmasın
        let sanitized = normTr(rawText);

        if (dateInfo && dateInfo.matchedFragments) {
            dateInfo.matchedFragments.forEach(frag => {
                if (frag) sanitized = sanitized.replace(normTr(frag), ' ');
            });
        }
        if (instInfo && instInfo.matchedFragments) {
            instInfo.matchedFragments.forEach(frag => {
                if (frag) sanitized = sanitized.replace(normTr(frag), ' ');
            });
        }

        // Yılları temizle (2020-2035)
        sanitized = sanitized.replace(/\b20[23]\d\b/g, ' ');

        // 1. Açık para birimi veya "bin" içeren sayılar öncelikli
        const explicitCurr = sanitized.match(/(?:₺\s*|tl\s*)?(\d+(?:[.,]\d+)*)\s*(?:bin\s*)?(?:tl|₺|lira|try)\b|(?:₺)\s*(\d+(?:[.,]\d+)*)(?:\s*bin)?|\b(\d+(?:[.,]\d+)*)\s*bin\b/i);
        if (explicitCurr) {
            const numPart = explicitCurr[1] || explicitCurr[2] || explicitCurr[3];
            const hasBin = /\bbin\b/i.test(explicitCurr[0]);
            const val = parseTurkishNumber(numPart, hasBin);
            if (!isNaN(val) && val > 0) {
                return { amount: val, matched: explicitCurr[0] };
            }
        }

        // 2. Para birimi yazılmamış düz sayı
        const plainNum = sanitized.match(/\b(\d+(?:[.,]\d+)*)\b/);
        if (plainNum) {
            const val = parseTurkishNumber(plainNum[1], false);
            if (!isNaN(val) && val > 0) {
                return { amount: val, matched: plainNum[0] };
            }
        }

        return { amount: null, matched: null };
    }

    function detectCategoryAndType(normText, instInfo) {
        const incomeHints = [
            'maas', 'gelir', 'ek gelir', 'prim', 'ikramiye', 'avans',
            'kira geliri', 'yatti', 'kazanc', 'hakedis', 'burs', 'emekli',
            'tahsilat', 'gelirim', 'odeme aldim', 'hesaba gecti'
        ];
        const expenseHints = ['fatura', 'faturasi', 'borc', 'borcu', 'taksit', 'gider', 'harcama', 'ekstre', 'kredi'];

        const hasIncome = incomeHints.some(k => normText.includes(k));
        const hasExpenseHint = expenseHints.some(k => normText.includes(k));

        if (hasIncome && !hasExpenseHint) {
            return { type: 'income', category: 'gelir' };
        }

        // Fatura ve gider kategorileri
        if (/\b(dogalgaz|dogal gaz|igdas|baskentgaz|izmirgaz|agdas|bursagaz|palgaz|kombi)\b|\bgaz\b/.test(normText)) {
            return { type: 'expense', category: 'dogalgaz' };
        }
        if (/\b(elektrik|enerjisa|ck bogazici|gediz|toroslar|ayedas|baskent edas|yesilirmak|cedas)\b/.test(normText)) {
            return { type: 'expense', category: 'elektrik' };
        }
        if (/\b(su|suyu|suya|iski|aski|buski|izsu|koski|saski|teski|deski|meski)\b/.test(normText)) {
            return { type: 'expense', category: 'su' };
        }
        if (/\b(internet|fiber|turknet|superonline|ttnet|kablonet|millenicom|netspeed|wifi|modem)\b/.test(normText)) {
            return { type: 'expense', category: 'internet' };
        }
        if (/\b(telefon|turkcell|vodafone|turk telekom|hat faturasi|cep faturasi|mobil hat)\b/.test(normText)) {
            return { type: 'expense', category: 'telefon' };
        }
        if (instInfo && instInfo.isInstallment) {
            return { type: 'expense', category: 'taksit' };
        }
        if (/\b(banka|kredi karti|ekstre|kart borcu|kredi borcu|kredi|ziraat|garanti|is bankasi|akbank|yapi kredi|finansbank|qnb|enpara|halkbank|vakifbank|teb|denizbank|ing|hsbc|kuveyt|albaraka|borc|borcu)\b/.test(normText)) {
            return { type: 'expense', category: 'banka' };
        }

        if (hasIncome) {
            return { type: 'income', category: 'gelir' };
        }

        return { type: 'expense', category: 'diger' };
    }

    function buildCleanTitle(rawText, category, dateInfo, instInfo, amountInfo) {
        let work = ' ' + rawText + ' ';

        // Bilinen tarih ve tutar ifadelerini çıkar (Türkçe karakter duyarsız eşleşme dahil)
        const toStrip = [];
        if (dateInfo && dateInfo.matchedFragments) toStrip.push(...dateInfo.matchedFragments);
        if (instInfo && instInfo.matchedFragments) toStrip.push(...instInfo.matchedFragments);
        if (amountInfo && amountInfo.matched) toStrip.push(amountInfo.matched);

        toStrip.forEach(s => {
            if (!s) return;
            const escaped = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            work = work.replace(new RegExp(escaped, 'gi'), ' ');
        });

        // Ayrıca metinde kalan "15 ekim", "ayın 15'i" gibi tarih kalıplarını doğrudan raw üzerinden temizle
        work = work
            .replace(/\b(?:ay[ıi]n|ay[ıi]n[ıi]n)\s*(0?[1-9]|[12]\d|3[01])(?:['’]?(?:[ıiuü]|s[ıiuü]|y[ıiuü]|[ıi]ne|una|[ıi]nde|unda|na|ne|a|e))?\b/gi, ' ')
            .replace(/\b\d+(?:[.,]\d+)?\s*(?:bin\s*)?(?:tl|₺|lira|try)\b/gi, ' ');

        // Türkçe komut ve gürültü kelimelerini çıkar
        const noiseWords = [
            'ekle', 'ekler misin', 'eklesene', 'kaydet', 'kayit et', 'yaz', 'gir', 'olustur',
            'gideri', 'gider', 'geliri', 'olarak', 'tutarinda', 'tutari', 'fiyati',
            'odendi', 'odenmis', 'odedim', 'odenmedi', 'bekliyor', 'yatti',
            'yap', 'isaretle', 'tl', 'lira', 'try', '₺', 'lutfen', 'bana', 'icin',
            'bugun', 'yarin', 'dun', 'bu ay', 'gecen ay', 'gelecek ay', 'ayina', 'ayin'
        ];
        if (category === 'taksit') {
            noiseWords.push('taksit', 'taksiti', 'taksitli');
        }

        const tokens = work.trim().split(/\s+/).filter(tok => {
            if (!tok) return false;
            const n = normTr(tok).replace(/[.,!?;:]+$/g, '');
            if (!n) return false;
            if (noiseWords.includes(n)) return false;
            if (/^\d+$/.test(n)) return false;
            return true;
        });

        let cleaned = tokens.join(' ').replace(/^[-•,.:;]+|[-•,.:;]+$/g, '').trim();
        if (!cleaned || cleaned.length < 2) {
            return getCategoryMeta(category).name;
        }

        const nCleaned = normTr(cleaned);
        if (nCleaned === 'su' || nCleaned === 'su faturasi' || nCleaned === 'su fatura') return 'Su Faturası';
        if (nCleaned === 'elektrik' || nCleaned === 'elektrik faturasi' || nCleaned === 'elektrik fatura') return 'Elektrik Faturası';
        if (nCleaned === 'internet' || nCleaned === 'internet faturasi' || nCleaned === 'internet fatura') return 'İnternet Faturası';
        if (nCleaned === 'dogalgaz' || nCleaned === 'dogal gaz' || nCleaned === 'dogalgaz faturasi') return 'Doğalgaz Faturası';
        if (nCleaned === 'telefon' || nCleaned === 'telefon faturasi') return 'Kişisel Telefon Faturam';
        if (nCleaned === 'maas' || nCleaned === 'maas geliri' || nCleaned === 'aylik maas') return 'Aylık Maaş Geliri';

        return toTitleCaseTr(cleaned);
    }

    function detectPaidOnCreate(normText, isIncome) {
        if (/\b(odenmedi|odenmemis|bekliyor|yatmadi)\b/.test(normText)) return false;
        if (/\b(odendi|odenmis|odedim|tamamlandi|kapandi)\b/.test(normText)) return true;
        if (isIncome && /\b(yatti|aldim|geldi|hesaba gecti)\b/.test(normText)) return true;
        return false;
    }

    // ==================== EŞLEŞTİRME & ARAMA ====================

    function findMatchingTransactions(queryNorm, list) {
        if (!queryNorm) return [];
        const stop = new Set(['fatura', 'faturasi', 'faturasini', 'borc', 'borcu', 'borcunu', 'odeme', 'odemesi', 'odemesini', 'kayit', 'kaydi', 'kaydini', 'taksit', 'taksiti', 'taksitini', 'bu', 'ay', 'lutfen', 'icin', 'tutari', 'tutarini', 'tarihi', 'tarihini']);
        const queryTokens = queryNorm
            .replace(/[^a-z0-9\s]/g, ' ')
            .split(/\s+/)
            .filter(t => t.length >= 2 && !stop.has(t));

        // Doğrudan kategori ipucu var mı?
        const catGuess = detectCategoryAndType(queryNorm, { isInstallment: /\btaksit/.test(queryNorm) });

        const scored = [];
        list.forEach(tx => {
            const titleN = normTr(tx.title || '');
            const instN = normTr(tx.installmentTitle || '');
            const metaN = normTr(getCategoryMeta(tx.category).name);
            const notesN = normTr(tx.notes || '');

            let score = 0;

            // Tam veya alt dize eşleşmesi
            queryTokens.forEach(tok => {
                // Türkçe ekleri gevşek eşleştirmek için ilk 4+ karakter kök kontrolü
                const stem = tok.length >= 5 ? tok.slice(0, Math.max(4, tok.length - 2)) : tok;
                if (titleN.includes(tok)) score += 10;
                else if (tok.length >= 5 && titleN.includes(stem)) score += 7;

                if (instN.includes(tok)) score += 8;
                if (metaN.includes(tok)) score += 5;
                if (notesN.includes(tok)) score += 3;
            });

            if (catGuess && catGuess.category !== 'diger' && tx.category === catGuess.category) {
                score += 6;
            }

            if (score > 0) {
                scored.push({ tx, score });
            }
        });

        scored.sort((a, b) => b.score - a.score);
        if (scored.length === 0) return [];
        const topScore = scored[0].score;
        // En iyi skora çok yakın adayları döndür (ör. aynı isimde 2 taksit)
        return scored.filter(s => s.score >= Math.max(6, topScore - 2)).map(s => s.tx);
    }

    function extractSubjectFromCommand(rawText) {
        const norm = normTr(rawText);
        // Komut fiillerini ve yardımcı sözcükleri temizle
        return norm
            .replace(/\b(odendi|odenmedi|odenmis|olarak|yap|isaretle|odedim|sil|kaldir|cikar|guncelle|degistir|duzenle|tutari|tutarini|tarihi|tarihini|lutfen|bana|kaydini|kaydi|faturasini|borcunu|taksitini)\b/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    // ==================== VERİTABANI İŞLEMLERİ ====================

    async function persistSave(item) {
        const d = db();
        const b = bridge();
        if (!d || !b) throw new Error('Veritabanı hazır değil');
        const saved = await d.saveTransaction(item);
        await b.loadData();
        b.setupYearMonthSelectors();
        b.renderAll();
        b.triggerAutoSync();
        return saved;
    }

    async function persistDelete(id) {
        const d = db();
        const b = bridge();
        if (!d || !b) throw new Error('Veritabanı hazır değil');
        await d.deleteTransaction(id);
        await b.loadData();
        b.setupYearMonthSelectors();
        b.renderAll();
        b.triggerAutoSync();
    }

    async function applyUndo() {
        const undo = AssistantState.lastUndo;
        if (!undo) {
            return { text: 'Geri alınabilecek yakın tarihli bir işlem bulunmuyor.' };
        }

        const d = db();
        const b = bridge();
        try {
            if (undo.type === 'create') {
                await d.deleteTransaction(undo.item.id);
            } else if (undo.type === 'batch_create') {
                for (const it of undo.items) {
                    await d.deleteTransaction(it.id);
                }
            } else if (undo.type === 'update') {
                await d.saveTransaction(undo.before);
            } else if (undo.type === 'batch_update') {
                for (const prev of undo.beforeItems) {
                    await d.saveTransaction(prev);
                }
            } else if (undo.type === 'delete') {
                for (const prev of undo.items) {
                    await d.saveTransaction(prev);
                }
            }

            await b.loadData();
            b.setupYearMonthSelectors();
            b.renderAll();
            b.triggerAutoSync();

            const desc = undo.label || 'Son işlem';
            AssistantState.lastUndo = null;
            return {
                text: `↩️ Tamamdır, **${desc}** işlemi geri alındı ve defteriniz eski haline döndürüldü.`
            };
        } catch (err) {
            return { text: `Geri alma sırasında bir sorun oluştu: ${err.message}` };
        }
    }

    // ==================== NİYET & YANIT ÜRETİCİ (AI DAVRANIŞI) ====================

    function buildRecordCardHtml(tx, badgeLabel, canUndo) {
        const meta = getCategoryMeta(tx.category);
        const isInc = tx.type === 'income';
        const sign = isInc ? '+' : '-';
        const colorStyle = isInc ? 'color: var(--success);' : 'color: var(--text-main);';
        const statusHtml = tx.isPaid
            ? `<span class="status-pill status-paid" style="margin:0;">Ödendi</span>`
            : `<span class="status-pill status-unpaid" style="margin:0;">Bekliyor</span>`;

        return `
            <div class="ai-card">
                <div class="ai-card-header">
                    <span>${meta.emoji} ${escapeHtml(tx.title)}</span>
                    <span style="font-size: 0.7rem; color: var(--primary);">${escapeHtml(badgeLabel)}</span>
                </div>
                <div class="ai-list-item" style="margin-top: 4px;">
                    <div class="ai-list-item-left">
                        <div>
                            <div class="ai-list-sub">${escapeHtml(meta.name)} • ${formatDateTR(tx.dueDate)}</div>
                        </div>
                    </div>
                    <div class="ai-list-right">
                        <strong style="${colorStyle}">${sign}${formatCurrency(tx.amount)}</strong>
                        ${statusHtml}
                    </div>
                </div>
                <div class="ai-inline-actions">
                    <button type="button" class="ai-mini-btn" data-ai-action="inspect" data-tx-id="${escapeHtml(tx.id)}">
                        🔍 Detay / Düzenle
                    </button>
                    ${canUndo ? `<button type="button" class="ai-mini-btn danger" data-ai-action="undo">↩️ Geri Al</button>` : ''}
                </div>
            </div>
        `;
    }

    function buildSummaryResponse(year, month) {
        const list = getPeriodTransactions(year, month);
        const analytics = window.Analytics
            ? window.Analytics.calculateMonthlyAnalytics(getTransactions(), year, month)
            : { totalIncome: 0, totalExpense: 0, totalPaidExpenses: 0, totalUnpaidExpenses: 0, netSavings: 0, totalBills: 0, totalInstallments: 0, totalBankDebts: 0, totalOtherExpenses: 0, monthlyTx: list };

        const periodName = `${MONTHS_TR[month - 1]} ${year}`;

        if (list.length === 0) {
            return {
                text: `**${periodName}** dönemi için henüz hiç kayıt bulunmuyor. İsterseniz hemen ekleyebilirim; örneğin *"Elektrik 850 TL ekle"* veya *"Maaş 50000 TL yattı"* yazabilirsiniz.`
            };
        }

        const expenses = list.filter(t => t.type !== 'income');
        const unpaidList = expenses.filter(t => !t.isPaid);
        const paidCount = expenses.filter(t => t.isPaid).length;

        // Akıllı içgörü (Insight) hesaplama
        let insight = '';
        if (analytics.totalIncome > 0) {
            const ratio = Math.round(((analytics.totalIncome - analytics.totalExpense) / analytics.totalIncome) * 100);
            if (ratio >= 20) {
                insight = `💡 **Durum Yorumu:** Gelirinizin yaklaşık **%${ratio}** kadarını koruyorsunuz, bütçe dengeniz oldukça sağlıklı görünüyor.`;
            } else if (ratio >= 0) {
                insight = `💡 **Durum Yorumu:** Geliriniz giderlerinizi karşılıyor (%${ratio} artı bakiye), ancak kalan ödemelere dikkat etmenizde fayda var.`;
            } else {
                insight = `⚠️ **Dikkat:** Bu ay toplam gideriniz gelirinizden **${formatCurrency(Math.abs(analytics.netSavings))}** daha yüksek görünüyor.`;
            }
        } else {
            insight = `💡 **Not:** Bu dönem için henüz gelir kaydı eklenmemiş; gelir eklerseniz net bakiye dengenizi daha net hesaplayabilirim.`;
        }

        // En yüksek gider kalemi
        if (expenses.length > 0) {
            const topExp = [...expenses].sort((a, b) => Number(b.amount) - Number(a.amount))[0];
            insight += ` En yüksek harcamanız **${escapeHtml(topExp.title)}** (${formatCurrency(topExp.amount)}).`;
        }

        const netColor = analytics.netSavings >= 0 ? 'var(--success)' : 'var(--danger)';

        const cardHtml = `
            <div class="ai-card">
                <div class="ai-card-header">
                    <span>📊 ${periodName} Özeti</span>
                    <span style="font-size: 0.72rem; color: var(--text-muted);">${list.length} Kayıt</span>
                </div>
                <div class="ai-stat-grid">
                    <div class="ai-stat-cell">
                        <span class="ai-stat-label">Toplam Gelir</span>
                        <span class="ai-stat-val" style="color: var(--success);">${formatCurrency(analytics.totalIncome)}</span>
                    </div>
                    <div class="ai-stat-cell">
                        <span class="ai-stat-label">Toplam Gider</span>
                        <span class="ai-stat-val" style="color: var(--danger);">${formatCurrency(analytics.totalExpense)}</span>
                    </div>
                    <div class="ai-stat-cell">
                        <span class="ai-stat-label">Ödenen (${paidCount})</span>
                        <span class="ai-stat-val">${formatCurrency(analytics.totalPaidExpenses)}</span>
                    </div>
                    <div class="ai-stat-cell">
                        <span class="ai-stat-label">Kalan (${unpaidList.length})</span>
                        <span class="ai-stat-val" style="color: var(--warning);">${formatCurrency(analytics.totalUnpaidExpenses)}</span>
                    </div>
                </div>
                <div class="ai-list-item" style="margin-top: 6px;">
                    <span style="font-weight: 600;">Net Bakiye</span>
                    <strong style="color: ${netColor}; font-size: 0.92rem;">${formatCurrency(analytics.netSavings)}</strong>
                </div>
                <div class="ai-insight-box">${insight}</div>
            </div>
        `;

        return {
            text: `**${periodName}** dönemine ait finansal özetinizi hazırladım:`,
            extraHtml: cardHtml
        };
    }

    function buildCompareResponse(year, month) {
        let prevMonth = month - 1;
        let prevYear = year;
        if (prevMonth < 1) {
            prevMonth = 12;
            prevYear -= 1;
        }

        const curName = `${MONTHS_TR[month - 1]} ${year}`;
        const prevName = `${MONTHS_TR[prevMonth - 1]} ${prevYear}`;

        const calc = window.Analytics ? window.Analytics.calculateMonthlyAnalytics : null;
        if (!calc) return { text: 'Analiz modülü yüklenemedi.' };

        const cur = calc(getTransactions(), year, month);
        const prev = calc(getTransactions(), prevYear, prevMonth);

        if (prev.monthlyTx.length === 0 && cur.monthlyTx.length === 0) {
            return { text: `Ne **${curName}** ne de **${prevName}** döneminde kayıt bulunmadığı için karşılaştırma yapamıyorum.` };
        }

        const expDiff = cur.totalExpense - prev.totalExpense;
        const incDiff = cur.totalIncome - prev.totalIncome;
        let comment = '';
        if (prev.totalExpense > 0) {
            const pct = Math.round((Math.abs(expDiff) / prev.totalExpense) * 100);
            if (expDiff > 0) {
                comment = `📈 Giderleriniz geçen aya göre **${formatCurrency(expDiff)} (%${pct}) artmış** görünüyor.`;
            } else if (expDiff < 0) {
                comment = `📉 Harika! Giderleriniz geçen aya göre **${formatCurrency(Math.abs(expDiff))} (%${pct}) azalmış**.`;
            } else {
                comment = `⚖️ Gider toplamınız geçen ayla birebir aynı.`;
            }
        } else {
            comment = `ℹ️ ${prevName} dönemi boş olduğu için harcama değişim yüzdesi hesaplanamadı.`;
        }

        const cardHtml = `
            <div class="ai-card">
                <div class="ai-card-header">
                    <span>📈 Dönem Karşılaştırması</span>
                </div>
                <div class="ai-stat-grid">
                    <div class="ai-stat-cell">
                        <span class="ai-stat-label">${prevName} Gider</span>
                        <span class="ai-stat-val">${formatCurrency(prev.totalExpense)}</span>
                    </div>
                    <div class="ai-stat-cell">
                        <span class="ai-stat-label">${curName} Gider</span>
                        <span class="ai-stat-val">${formatCurrency(cur.totalExpense)}</span>
                    </div>
                    <div class="ai-stat-cell">
                        <span class="ai-stat-label">${prevName} Gelir</span>
                        <span class="ai-stat-val">${formatCurrency(prev.totalIncome)}</span>
                    </div>
                    <div class="ai-stat-cell">
                        <span class="ai-stat-label">${curName} Gelir</span>
                        <span class="ai-stat-val">${formatCurrency(cur.totalIncome)}</span>
                    </div>
                </div>
                <div class="ai-insight-box">${comment}${incDiff !== 0 ? ` Gelir farkı: ${incDiff > 0 ? '+' : ''}${formatCurrency(incDiff)}.` : ''}</div>
            </div>
        `;

        return {
            text: `**${curName}** ile **${prevName}** dönemlerini karşılaştırdım:`,
            extraHtml: cardHtml
        };
    }

    function buildListResponse(title, items, allowQuickPay) {
        if (!items || items.length === 0) {
            return { text: `${title} için eşleşen herhangi bir kayıt bulamadım.` };
        }

        const total = items.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
        const rowsHtml = items.slice(0, 12).map(tx => {
            const meta = getCategoryMeta(tx.category);
            const isInc = tx.type === 'income';
            const payBtn = (allowQuickPay && !tx.isPaid && !isInc)
                ? `<button type="button" class="ai-mini-btn primary" data-ai-action="quick-pay" data-tx-id="${escapeHtml(tx.id)}">✓ Öde</button>`
                : '';
            return `
                <div class="ai-list-item">
                    <div class="ai-list-item-left" style="cursor: pointer;" data-ai-action="inspect" data-tx-id="${escapeHtml(tx.id)}">
                        <span>${meta.emoji}</span>
                        <div style="min-width: 0;">
                            <div class="ai-list-title">${escapeHtml(tx.title)}</div>
                            <div class="ai-list-sub">${formatDateTR(tx.dueDate)} • ${tx.isPaid ? 'Ödendi' : 'Bekliyor'}</div>
                        </div>
                    </div>
                    <div class="ai-list-right">
                        <strong style="color: ${isInc ? 'var(--success)' : 'var(--text-main)'}; font-size: 0.8rem;">${formatCurrency(tx.amount)}</strong>
                        ${payBtn}
                    </div>
                </div>
            `;
        }).join('');

        const moreNote = items.length > 12 ? `<div style="font-size: 0.72rem; color: var(--text-muted); margin-top: 6px;">+${items.length - 12} kayıt daha mevcut.</div>` : '';

        return {
            text: `**${title}** (${items.length} kayıt, Toplam: **${formatCurrency(total)}**):`,
            extraHtml: `
                <div class="ai-card">
                    <div class="ai-list">${rowsHtml}</div>
                    ${moreNote}
                </div>
            `
        };
    }

    async function executeCreateItems(parsedItems) {
        const created = [];
        for (const item of parsedItems) {
            const txObj = {
                type: item.type,
                category: item.category,
                title: item.title,
                amount: item.amount,
                dueDate: item.dueDate,
                isPaid: item.isPaid,
                paidDate: item.isPaid ? (item.dueDate || new Date().toISOString().split('T')[0]) : null,
                notes: 'Akıllı Asistan ile eklendi',
                receiptImage: null
            };
            if (item.category === 'taksit') {
                txObj.installmentTitle = item.title;
                txObj.installmentCurrent = item.installmentCurrent || 1;
                txObj.installmentTotal = item.installmentTotal || 12;
            }
            const saved = await persistSave(txObj);
            created.push(saved);
        }

        if (created.length === 1) {
            const c = created[0];
            AssistantState.lastUndo = { type: 'create', item: c, label: `${c.title} ekleme` };
            const verb = c.type === 'income' ? 'gelir olarak eklendi' : (c.isPaid ? 'ödendi olarak kaydedildi' : 'deftere eklendi');
            return {
                text: `✅ Anlaşıldı! **${c.title}** (${formatCurrency(c.amount)}) ${verb}.`,
                extraHtml: buildRecordCardHtml(c, 'Yeni Kayıt', true)
            };
        }

        AssistantState.lastUndo = { type: 'batch_create', items: created, label: `${created.length} toplu kayıt ekleme` };
        const total = created.reduce((s, x) => s + Number(x.amount || 0), 0);
        const rows = created.map(c => {
            const meta = getCategoryMeta(c.category);
            return `
                <div class="ai-list-item">
                    <div class="ai-list-item-left">
                        <span>${meta.emoji}</span>
                        <div style="min-width:0;">
                            <div class="ai-list-title">${escapeHtml(c.title)}</div>
                            <div class="ai-list-sub">${formatDateTR(c.dueDate)} • ${c.isPaid ? 'Ödendi' : 'Bekliyor'}</div>
                        </div>
                    </div>
                    <div class="ai-list-right">
                        <strong>${formatCurrency(c.amount)}</strong>
                    </div>
                </div>
            `;
        }).join('');

        return {
            text: `✅ Toplam **${created.length} adet kayıt** (${formatCurrency(total)}) başarıyla işlendi!`,
            extraHtml: `
                <div class="ai-card">
                    <div class="ai-list">${rows}</div>
                    <div class="ai-inline-actions">
                        <button type="button" class="ai-mini-btn danger" data-ai-action="undo">↩️ Hepsini Geri Al</button>
                    </div>
                </div>
            `
        };
    }

    function parseSingleDraft(rawSegment, baseYear, baseMonth) {
        const norm = normTr(rawSegment);
        const dateInfo = extractDateInfo(rawSegment, baseYear, baseMonth);
        const instInfo = extractInstallmentInfo(rawSegment);
        const amountInfo = extractAmount(rawSegment, dateInfo, instInfo);
        const catInfo = detectCategoryAndType(norm, instInfo);
        const title = buildCleanTitle(rawSegment, catInfo.category, dateInfo, instInfo, amountInfo);
        const isPaid = detectPaidOnCreate(norm, catInfo.type === 'income');

        return {
            raw: rawSegment,
            type: catInfo.type,
            category: catInfo.category,
            title,
            amount: amountInfo.amount,
            dueDate: dateInfo.dueDate,
            isPaid,
            installmentCurrent: instInfo.current,
            installmentTotal: instInfo.total,
            explicitPeriod: dateInfo.explicitPeriod
        };
    }

    async function handlePendingAction(rawText) {
        const pending = AssistantState.pendingAction;
        if (!pending) return null;

        const norm = normTr(rawText);

        // Kullanıcı açıkça iptal ederse
        if (/^(iptal|vazgec|hayir|yok|istemiyorum|bosver)$/.test(norm)) {
            AssistantState.pendingAction = null;
            return { text: 'Tamamdır, bekleyen işlemi iptal ettim. Başka nasıl yardımcı olabilirim?' };
        }

        // 1. Silme onayı bekleniyorsa
        if (pending.type === 'confirm_delete') {
            if (/^(evet|onay|onayla|onayliyorum|sil|tamam|olur|ok|yap)$/.test(norm)) {
                AssistantState.pendingAction = null;
                const deletedCopies = pending.items.map(x => ({ ...x }));
                for (const item of pending.items) {
                    await persistDelete(item.id);
                }
                AssistantState.lastUndo = {
                    type: 'delete',
                    items: deletedCopies,
                    label: deletedCopies.length === 1 ? `${deletedCopies[0].title} silme` : `${deletedCopies.length} kayıt silme`
                };
                const nameText = deletedCopies.length === 1
                    ? `**${deletedCopies[0].title}**`
                    : `**${deletedCopies.length} kayıt**`;
                return {
                    text: `🗑️ ${nameText} silindi.`,
                    extraHtml: `<div class="ai-inline-actions"><button type="button" class="ai-mini-btn danger" data-ai-action="undo">↩️ Silineni Geri Al</button></div>`
                };
            }
            // Yeni bambaşka bir komut yazdıysa pending'i bırakıp normal işlemeye geç
            AssistantState.pendingAction = null;
            return null;
        }

        // 2. Tutar eksikliği tamamlama
        if (pending.type === 'awaiting_amount') {
            const active = getActivePeriod();
            const dateInfo = extractDateInfo(rawText, active.year, active.month);
            const amountInfo = extractAmount(rawText, dateInfo, null);
            if (amountInfo.amount && amountInfo.amount > 0) {
                const draft = { ...pending.draft };
                draft.amount = amountInfo.amount;
                if (dateInfo.explicitPeriod) draft.dueDate = dateInfo.dueDate;
                if (detectPaidOnCreate(norm, draft.type === 'income')) draft.isPaid = true;
                AssistantState.pendingAction = null;
                return await executeCreateItems([draft]);
            }
            // Başka bir soru sorduysa normal akışa bırak
            if (rawText.trim().split(/\s+/).length >= 3 || /\?/.test(rawText)) {
                AssistantState.pendingAction = null;
                return null;
            }
            return {
                text: `**${pending.draft.title}** için geçerli bir tutar göremedim. Örneğin *"850 TL"* şeklinde yazabilir veya *"iptal"* diyebilirsiniz.`
            };
        }

        // 3. Çoklu eşleşme seçimi (disambiguation)
        if (pending.type === 'disambiguate') {
            const cands = pending.candidates || [];
            let chosen = [];

            if (/^(hepsi|tumu|hepsini|tumunu)$/.test(norm)) {
                chosen = cands;
            } else {
                const numMatch = norm.match(/\b(\d+)\b/);
                if (numMatch) {
                    const idx = parseInt(numMatch[1], 10) - 1;
                    if (idx >= 0 && idx < cands.length) chosen = [cands[idx]];
                } else if (/^birinci/.test(norm) && cands[0]) {
                    chosen = [cands[0]];
                } else if (/^ikinci/.test(norm) && cands[1]) {
                    chosen = [cands[1]];
                } else if (/^ucuncu/.test(norm) && cands[2]) {
                    chosen = [cands[2]];
                } else {
                    const sub = findMatchingTransactions(norm, cands);
                    if (sub.length > 0) chosen = [sub[0]];
                }
            }

            if (chosen.length === 0) {
                AssistantState.pendingAction = null;
                return null;
            }

            AssistantState.pendingAction = null;
            return await runOperationOnTargets(pending.operation, chosen, pending.payload);
        }

        return null;
    }

    async function runOperationOnTargets(operation, targets, payload) {
        if (operation === 'mark_paid' || operation === 'mark_unpaid') {
            const makePaid = operation === 'mark_paid';
            const beforeItems = targets.map(t => ({ ...t }));
            const updated = [];

            for (const tx of targets) {
                const copy = { ...tx };
                copy.isPaid = makePaid;
                copy.paidDate = makePaid ? new Date().toISOString().split('T')[0] : null;
                if (payload && payload.newAmount && targets.length === 1) {
                    copy.amount = payload.newAmount;
                }
                await persistSave(copy);
                updated.push(copy);
            }

            AssistantState.lastUndo = {
                type: 'batch_update',
                beforeItems,
                label: updated.length === 1
                    ? `${updated[0].title} (${makePaid ? 'Ödendi' : 'Bekliyor'})`
                    : `${updated.length} kayıt durum güncelleme`
            };

            if (updated.length === 1) {
                const u = updated[0];
                return {
                    text: makePaid
                        ? `✅ **${u.title}** (${formatCurrency(u.amount)}) ödendi olarak işaretlendi.`
                        : `⏳ **${u.title}** tekrar ödenmedi (bekliyor) durumuna alındı.`,
                    extraHtml: buildRecordCardHtml(u, 'Güncellendi', true)
                };
            }

            return {
                text: `✅ **${updated.length} kayıt** ${makePaid ? 'ödendi' : 'ödenmedi'} olarak güncellendi.`,
                extraHtml: `<div class="ai-inline-actions"><button type="button" class="ai-mini-btn danger" data-ai-action="undo">↩️ Geri Al</button></div>`
            };
        }

        if (operation === 'update_fields') {
            const tx = targets[0];
            const before = { ...tx };
            const copy = { ...tx };
            if (payload.newAmount) copy.amount = payload.newAmount;
            if (payload.newDueDate) copy.dueDate = payload.newDueDate;

            await persistSave(copy);
            AssistantState.lastUndo = { type: 'update', before, label: `${copy.title} güncelleme` };
            return {
                text: `✏️ **${copy.title}** kaydını güncelledim.`,
                extraHtml: buildRecordCardHtml(copy, 'Güncellendi', true)
            };
        }

        if (operation === 'delete') {
            AssistantState.pendingAction = { type: 'confirm_delete', items: targets };
            const desc = targets.length === 1
                ? `**${targets[0].title}** (${formatCurrency(targets[0].amount)} • ${formatDateTR(targets[0].dueDate)})`
                : `eşleşen **${targets.length} kaydı**`;
            return {
                text: `🗑️ ${desc} silmek üzeresiniz. Onaylıyor musunuz?`,
                extraHtml: `
                    <div class="ai-inline-actions">
                        <button type="button" class="ai-mini-btn danger" data-ai-action="confirm-yes">✓ Evet, Sil</button>
                        <button type="button" class="ai-mini-btn" data-ai-action="confirm-no">İptal</button>
                    </div>
                `
            };
        }

        return { text: 'İşlem tamamlandı.' };
    }

    function askDisambiguation(operation, candidates, payload) {
        AssistantState.pendingAction = { type: 'disambiguate', operation, candidates: candidates.slice(0, 5), payload };
        const optsHtml = candidates.slice(0, 5).map((tx, idx) => {
            const meta = getCategoryMeta(tx.category);
            return `
                <div class="ai-list-item">
                    <div class="ai-list-item-left">
                        <span>${idx + 1}. ${meta.emoji}</span>
                        <div style="min-width:0;">
                            <div class="ai-list-title">${escapeHtml(tx.title)}</div>
                            <div class="ai-list-sub">${formatDateTR(tx.dueDate)} • ${formatCurrency(tx.amount)}</div>
                        </div>
                    </div>
                    <button type="button" class="ai-mini-btn primary" data-ai-action="pick-index" data-pick-idx="${idx + 1}">Seç</button>
                </div>
            `;
        }).join('');

        return {
            text: `Birden fazla eşleşen kayıt buldum. Hangisi için işlem yapayım? *(Numara seçebilir veya "hepsi" yazabilirsiniz)*`,
            extraHtml: `
                <div class="ai-card">
                    <div class="ai-list">${optsHtml}</div>
                    <div class="ai-inline-actions">
                        <button type="button" class="ai-mini-btn" data-ai-action="pick-all">Hepsi</button>
                        <button type="button" class="ai-mini-btn" data-ai-action="confirm-no">İptal</button>
                    </div>
                </div>
            `
        };
    }

    async function processUserMessage(rawText) {
        const trimmed = (rawText || '').trim();
        if (!trimmed) return null;

        // Önce bekleyen çok turlu konuşma varsa kontrol et
        const pendingRes = await handlePendingAction(trimmed);
        if (pendingRes) return pendingRes;

        const norm = normTr(trimmed);
        const active = getActivePeriod();
        const dateInfo = extractDateInfo(trimmed, active.year, active.month);
        const targetYear = dateInfo.year;
        const targetMonth = dateInfo.month;
        const periodList = getPeriodTransactions(targetYear, targetMonth);
        const periodName = `${MONTHS_TR[targetMonth - 1]} ${targetYear}`;

        // 1. Geri Al
        if (/^(geri al|son islemi geri al|islemi geri al|vazgec|undo)$/.test(norm) || /\bgeri al\b/.test(norm)) {
            return await applyUndo();
        }

        // 2. Sohbeti Temizle
        if (/^(sohbeti temizle|mesajlari temizle|ekrani temizle|yeni sohbet)$/.test(norm)) {
            clearConversation(false);
            return { text: '🧹 Sohbet geçmişini temizledim. Yeni bir komut veya soru yazabilirsiniz!' };
        }

        // 3. Yardım / Komutlar
        if (/\b(yardim|ne yapabilirsin|neler yapabilirsin|komutlar|nasil kullanilir|ornek|yetenek)\b/.test(norm)) {
            return {
                text: `Size tamamen cihaz içinde, internet gerektirmeden birçok konuda yardımcı olabilirim:`,
                extraHtml: `
                    <div class="ai-card" style="line-height: 1.55;">
                        <div><strong>➕ Kayıt Ekleme:</strong> <em>"Elektrik faturası 850 TL ekle"</em>, <em>"Maaş 52 bin yattı"</em>, <em>"Su 300 ve internet 500 ekle"</em></div>
                        <div style="margin-top: 4px;"><strong>✅ Ödeme İşaretleme:</strong> <em>"Su faturasını ödendi yap"</em>, <em>"Elektriği ödedim"</em>, <em>"Tüm faturaları ödendi yap"</em></div>
                        <div style="margin-top: 4px;"><strong>✏️ Düzenleme & Silme:</strong> <em>"Elektriği 920 TL yap"</em>, <em>"Su tarihini ayın 20'si yap"</em>, <em>"Su faturasını sil"</em></div>
                        <div style="margin-top: 4px;"><strong>📊 Rapor & Analiz:</strong> <em>"Bu ay durumum ne?"</em>, <em>"Kalan borçlarım neler?"</em>, <em>"Geçen ayla karşılaştır"</em></div>
                        <div style="margin-top: 4px;"><strong>🧭 Kontrol & Geri Alma:</strong> <em>"Ekim ayına geç"</em>, <em>"Koyu mod aç"</em>, <em>"Drive'a yedekle"</em>, <em>"Geri al"</em></div>
                    </div>
                `
            };
        }

        // 4. Selamlama ve Sohbet
        if (/^(merhaba|selam|slm|selamlar|gunaydin|iyi gunler|iyi aksamlar|iyi geceler|nasilsin|naber|hey|hi|hello)[!.,?]*$/.test(norm)) {
            const curList = getPeriodTransactions(active.year, active.month);
            const unpaidCount = curList.filter(t => t.type !== 'income' && !t.isPaid).length;
            const statusHint = unpaidCount > 0
                ? `**${MONTHS_TR[active.month - 1]} ${active.year}** döneminde bekleyen **${unpaidCount}** ödemeniz bulunuyor.`
                : `**${MONTHS_TR[active.month - 1]} ${active.year}** dönemi için bekleyen ödemeniz görünmüyor.`;
            return {
                text: `Merhaba! 👋 Ben Gelir-Gider Defteri asistanınızım. ${statusHint} Kayıt eklemek, ödeme işaretlemek veya özet almak için ne isterseniz yazabilirsiniz.`
            };
        }

        if (/^(tesekkur|tesekkurler|sagol|sag ol|eyvallah|supersin|harika|mukemmel|eline saglik|tesekkur ederim)[!.,?]*$/.test(norm)) {
            return { text: 'Rica ederim! 😊 Her zaman buradayım, başka bir işlem yapmak isterseniz söylemeniz yeterli.' };
        }

        // 5. Uygulama Kontrol Komutları (Tema, Sekme, Dönem Geçişi, Drive Yedek)
        if (/\b(koyu mod|karanlik mod|koyu tema|karanlik tema)\b/.test(norm)) {
            const st = bridge().getState().settings;
            st.darkMode = 'dark';
            await db().saveSettings(st);
            bridge().applySettingsToDOM(st);
            return { text: '🌙 Koyu tema etkinleştirildi.' };
        }
        if (/\b(acik mod|gunduz mod|aydinlik mod|acik tema)\b/.test(norm)) {
            const st = bridge().getState().settings;
            st.darkMode = 'light';
            await db().saveSettings(st);
            bridge().applySettingsToDOM(st);
            return { text: '☀️ Açık tema etkinleştirildi.' };
        }
        if (/\b(drive|bulut).*(yedek|senkron)/.test(norm) || /\b(yedekle|senkronize et)\b/.test(norm)) {
            if (!window.GoogleDrive || !window.GoogleDrive.isSignedIn()) {
                return {
                    text: '☁️ Google Drive hesabınız henüz bağlı görünmüyor. İsterseniz sizi Ayarlar sekmesine yönlendirebilirim.',
                    extraHtml: `<div class="ai-inline-actions"><button type="button" class="ai-mini-btn primary" data-ai-action="go-tab" data-tab="tab-settings">⚙️ Ayarları Aç</button></div>`
                };
            }
            try {
                await window.GoogleDrive.syncToDrive();
                return { text: '☁️ Verileriniz başarıyla Google Drive hesabınıza yedeklendi!' };
            } catch (e) {
                return { text: `☁️ Yedekleme sırasında bir hata oluştu: ${e.message}` };
            }
        }

        // Sekme geçişi ("analiz sekmesine geç", "kayıtları aç", "ana sayfaya dön")
        if (/\b(git|gec|ac|don)\b/.test(norm) && !/\b(sil|ekle|odendi|ne kadar|neler)\b/.test(norm)) {
            if (/\b(ana sayfa|anasayfa)\b/.test(norm)) {
                bridge().switchTab('tab-home');
                return { text: '🏠 Ana Sayfa sekmesine geçildi.' };
            }
            if (/\b(kayitlar|kayit sekme)\b/.test(norm)) {
                bridge().switchTab('tab-records');
                return { text: '📋 Kayıtlar sekmesine geçildi.' };
            }
            if (/\b(analiz|grafik|rapor sekme)\b/.test(norm)) {
                bridge().switchTab('tab-analysis');
                return { text: '📊 Analiz sekmesine geçildi.' };
            }
            if (/\b(ayar|ayarlar)\b/.test(norm)) {
                bridge().switchTab('tab-settings');
                return { text: '⚙️ Ayarlar sekmesine geçildi.' };
            }
            if (dateInfo.explicitPeriod && /\b(ayina|ayini|donemine|gec|ac|goster|don)\b/.test(norm)) {
                bridge().setPeriod(targetYear, targetMonth);
                return { text: `📅 Aktif hesap dönemi **${periodName}** olarak güncellendi. Tüm sekmeler artık bu dönemi gösteriyor.` };
            }
        }

        // 6. Karşılaştırma Sorgusu
        if (/\b(kiyasla|karsilastir|gecen aya gore|onceki aya gore|farki ne)\b/.test(norm)) {
            return buildCompareResponse(targetYear, targetMonth);
        }

        // 7. Silme Komutu
        if (/\b(sil|kaldir|cikar)\b/.test(norm) && !/\b(sohbet|mesaj|ekran)\b/.test(norm)) {
            if (/\bson (kaydi|ekledigim|islemi|kayit)\b/.test(norm)) {
                const all = getTransactions();
                if (all.length === 0) return { text: 'Silinecek herhangi bir kayıt bulunmuyor.' };
                const sorted = [...all].sort((a, b) => new Date(b.createdAt || b.updatedAt || 0) - new Date(a.createdAt || a.updatedAt || 0));
                return await runOperationOnTargets('delete', [sorted[0]]);
            }

            const subject = extractSubjectFromCommand(trimmed);
            const searchPool = periodList.length > 0 ? periodList : getTransactions();
            let matches = findMatchingTransactions(subject || norm, searchPool);
            if (matches.length === 0 && searchPool !== getTransactions()) {
                matches = findMatchingTransactions(subject || norm, getTransactions());
            }

            if (matches.length === 0) {
                return { text: `Silmek istediğiniz kayıtla eşleşen bir girdi bulamadım. İsterseniz tam adını veya kategorisini yazabilirsiniz.` };
            }
            if (matches.length > 1) {
                return askDisambiguation('delete', matches);
            }
            return await runOperationOnTargets('delete', [matches[0]]);
        }

        // 8. Ödendi / Ödenmedi İşaretleme
        const isMarkUnpaid = /\b(odenmedi|odenmemis|bekliyora al|yatmadi)\b/.test(norm) && /\b(yap|isaretle|al|cevir|getir|duzelt)\b/.test(norm);
        const isMarkPaid = (
            /\b(odendi|odenmis)\b/.test(norm) && /\b(yap|isaretle|al|cevir|getir)\b/.test(norm)
        ) || (
            /\bodedim\b/.test(norm) && !/\b(ekle|kaydet|yaz|gir|olustur)\b/.test(norm)
        );

        if (isMarkUnpaid || isMarkPaid) {
            const makePaid = !isMarkUnpaid;
            // "tüm faturaları / bekleyenleri ödendi yap"
            if (/\b(tum|hepsi|hepsini|butun)\b/.test(norm)) {
                let pool = periodList.filter(t => t.type !== 'income' && t.isPaid !== makePaid);
                if (/\bfatura/.test(norm)) {
                    const bills = ['su', 'elektrik', 'internet', 'dogalgaz', 'telefon'];
                    pool = pool.filter(t => bills.includes(t.category));
                }
                if (pool.length === 0) {
                    return { text: `**${periodName}** döneminde durumu değiştirilecek uygun kayıt bulunamadı.` };
                }
                return await runOperationOnTargets(makePaid ? 'mark_paid' : 'mark_unpaid', pool);
            }

            const instInfo = extractInstallmentInfo(trimmed);
            const amtInfo = extractAmount(trimmed, dateInfo, instInfo);
            const subject = extractSubjectFromCommand(trimmed);
            const matches = findMatchingTransactions(subject || norm, periodList);

            // Eğer kişi "elektrik 850 tl ödedim" yazdıysa ve bu ay öyle bir kayıt yoksa, doğrudan ödendi olarak yeni kayıt oluştur!
            if (matches.length === 0 && amtInfo.amount && makePaid) {
                const draft = parseSingleDraft(trimmed, targetYear, targetMonth);
                draft.amount = amtInfo.amount;
                draft.isPaid = true;
                return await executeCreateItems([draft]);
            }

            if (matches.length === 0) {
                return { text: `**${periodName}** döneminde bu isimde bir kayıt bulamadım. İsterseniz önce ekleyeyim mi?` };
            }
            if (matches.length > 1) {
                // Ödendi yapıyorsak önce henüz ödenmemiş olanları filtrele
                const relevant = matches.filter(m => m.isPaid !== makePaid);
                const finalCands = relevant.length > 0 ? relevant : matches;
                if (finalCands.length > 1) {
                    return askDisambiguation(makePaid ? 'mark_paid' : 'mark_unpaid', finalCands, { newAmount: amtInfo.amount });
                }
                return await runOperationOnTargets(makePaid ? 'mark_paid' : 'mark_unpaid', [finalCands[0]], { newAmount: amtInfo.amount });
            }

            return await runOperationOnTargets(makePaid ? 'mark_paid' : 'mark_unpaid', [matches[0]], { newAmount: amtInfo.amount });
        }

        // 9. Mevcut Kaydın Tutar / Tarih Güncellemesi
        const hasUpdateVerb = /\b(guncelle|degistir|duzenle|olarak yap)\b/.test(norm) ||
            (/\byap\b/.test(norm) && !/\b(ekle|kaydet|yaz|gir|olustur|odendi|odenmedi)\b/.test(norm));
        if (hasUpdateVerb) {
            const instInfo = extractInstallmentInfo(trimmed);
            const amtInfo = extractAmount(trimmed, dateInfo, instInfo);
            let subjectText = trimmed;
            if (amtInfo && amtInfo.matched) subjectText = subjectText.replace(amtInfo.matched, ' ');
            if (dateInfo && dateInfo.matchedFragments) {
                dateInfo.matchedFragments.forEach(f => {
                    if (f) subjectText = subjectText.replace(new RegExp(f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ');
                });
            }
            const subject = extractSubjectFromCommand(subjectText);
            const matches = findMatchingTransactions(subject || norm, periodList);

            const payload = {};
            if (amtInfo.amount) payload.newAmount = amtInfo.amount;
            if (dateInfo.matchedFragments.length > 0 || dateInfo.explicitPeriod) payload.newDueDate = dateInfo.dueDate;

            if (matches.length > 0) {
                if (!payload.newAmount && !payload.newDueDate) {
                    return { text: `Neyi güncelleyeceğimi anlayamadım; yeni tutarı (örn. *900 TL*) veya tarihi (örn. *ayın 20'si*) belirtir misiniz?` };
                }
                if (matches.length > 1) {
                    return askDisambiguation('update_fields', matches, payload);
                }
                return await runOperationOnTargets('update_fields', [matches[0]], payload);
            }

            // Eğer eşleşen kayıt yoksa ama tutar yazılmışsa yeni kayıt olarak oluştur (ör. "elektrik 850 tl yap")
            if (amtInfo.amount) {
                const draft = parseSingleDraft(trimmed, targetYear, targetMonth);
                if (draft.amount && draft.amount > 0) {
                    return await executeCreateItems([draft]);
                }
            }

            return { text: `**${periodName}** döneminde güncellenecek kaydı bulamadım.` };
        }

        // 10. Sorgular ve Raporlar (Soru veya Bilgi İsteme)
        const isExplicitAdd = /\b(ekle|ekler misin|eklesene|kaydet|yaz|gir|olustur|yatti|odeme aldim)\b/.test(norm);
        const instCheck = extractInstallmentInfo(trimmed);
        const amtCheck = extractAmount(trimmed, dateInfo, instCheck);

        const isQueryCue = /\?$/.test(trimmed) ||
            /\b(neler|hangileri|hangisi|ne kadar|kac|durum|ozet|listele|goster|bak|sorgula|varmi|var mi|kaldi|harcadim|odedim|borcum|gelirim|giderim|faturalar|taksitler|taksitlerim|borclarim)\b/.test(norm);

        if (isQueryCue && !isExplicitAdd && !amtCheck.amount) {
            // Ödenmemiş / Kalan / Yaklaşan / Günü Geçen
            if (/\b(odenmemis|kalan borc|bekleyen|odemedigim|odemediklerim|kalan odeme|yaklasan|gunu gecen|geciken|vadesi)\b/.test(norm)) {
                let unpaid = periodList.filter(t => t.type !== 'income' && !t.isPaid);
                let labelSuffix = 'Kalan / Bekleyen Ödemeler';
                if (/\bfatura/.test(norm)) {
                    const bills = ['su', 'elektrik', 'internet', 'dogalgaz', 'telefon'];
                    unpaid = unpaid.filter(t => bills.includes(t.category));
                    labelSuffix = 'Ödenmemiş Faturalar';
                } else if (/\btaksit/.test(norm)) {
                    unpaid = unpaid.filter(t => t.category === 'taksit');
                    labelSuffix = 'Ödenmemiş Taksitler';
                } else if (/\bbanka/.test(norm)) {
                    unpaid = unpaid.filter(t => t.category === 'banka');
                    labelSuffix = 'Ödenmemiş Banka Borçları';
                }
                if (/\b(yaklasan|gunu gecen|geciken)\b/.test(norm)) {
                    const getStatus = bridge().getDueStatus;
                    const urgent = unpaid.filter(t => getStatus(t.dueDate, t.isPaid).isDueSoon);
                    return buildListResponse(`${periodName} Yaklaşan / Günü Geçenler`, urgent, true);
                }
                return buildListResponse(`${periodName} ${labelSuffix}`, unpaid, true);
            }

            // Ödenenler
            if (/\b(odenen|odedigim|odediklerim|tamamlanan|neleri odedim)\b/.test(norm)) {
                const paid = periodList.filter(t => t.type !== 'income' && t.isPaid);
                return buildListResponse(`${periodName} Yapılan Ödemeler`, paid, false);
            }

            // En yüksek gider
            if (/\b(en yuksek|en buyuk|en pahali|en cok)\b/.test(norm)) {
                const exps = periodList.filter(t => t.type !== 'income');
                if (exps.length === 0) return { text: `**${periodName}** döneminde henüz gider kaydı bulunmuyor.` };
                const sorted = [...exps].sort((a, b) => Number(b.amount) - Number(a.amount));
                return buildListResponse(`${periodName} En Yüksek Giderler`, sorted.slice(0, 3), true);
            }

            // Dekontlu kayıtlar
            if (/\bdekont/.test(norm)) {
                const withReceipt = periodList.filter(t => !!t.receiptImage);
                return buildListResponse(`${periodName} Dekontlu Kayıtlar`, withReceipt, false);
            }

            // Genel özet
            if (/\b(ozet|durum|bakiye|ne kadar kaldi|gelir gider|harcama|toplam gider|durumum)\b/.test(norm)) {
                return buildSummaryResponse(targetYear, targetMonth);
            }

            // Kategori bazlı sorgular ("faturalar ne kadar?", "taksitlerim neler?", "banka borçlarım?")
            if (/\bfatura/.test(norm)) {
                const bills = ['su', 'elektrik', 'internet', 'dogalgaz', 'telefon'];
                const items = periodList.filter(t => bills.includes(t.category));
                return buildListResponse(`${periodName} Faturaları`, items, true);
            }
            if (/\btaksit/.test(norm)) {
                const items = periodList.filter(t => t.category === 'taksit');
                return buildListResponse(`${periodName} Taksitleri`, items, true);
            }
            if (/\bbanka|\bborc/.test(norm) && !/\bkalan borc/.test(norm)) {
                const items = periodList.filter(t => t.category === 'banka');
                return buildListResponse(`${periodName} Banka Borçları`, items, true);
            }
            if (/\b(maas|gelir|gelirler)\b/.test(norm)) {
                const items = periodList.filter(t => t.type === 'income');
                return buildListResponse(`${periodName} Gelirleri`, items, false);
            }

            // Metin araması (örn: "ziraat kayıtları neler?")
            const searchWords = extractSubjectFromCommand(trimmed)
                .replace(/\b(neler|hangileri|ne kadar|goster|listele|kayitlari|kayitlar|var mi|bu ay)\b/g, ' ')
                .trim();
            if (searchWords.length >= 2) {
                const matched = findMatchingTransactions(searchWords, periodList);
                if (matched.length > 0) {
                    return buildListResponse(`${periodName} — "${toTitleCaseTr(searchWords)}" Sonuçları`, matched, true);
                }
            }

            // Varsayılan soru cevabı olarak özet göster
            return buildSummaryResponse(targetYear, targetMonth);
        }

        // 11. Kayıt Ekleme (Tekli veya Çoklu / Toplu!)
        // Birden fazla satır, noktalı virgül veya " ve " / "," ile ayrılmış birden çok tutarlı öğe var mı?
        const rawSegments = trimmed
            .split(/\n|;|\s+ve\s+|,\s+(?=[^\d])/i)
            .map(s => s.trim())
            .filter(Boolean);

        if (rawSegments.length > 1) {
            const multiDrafts = [];
            for (const seg of rawSegments) {
                const d = parseSingleDraft(seg, targetYear, targetMonth);
                if (d.amount && d.amount > 0) {
                    // Eğer ana cümlenin sonunda "ekle" veya "ödendi" veya tarih varsa alt parçalara yay
                    if (detectPaidOnCreate(norm, d.type === 'income') && !d.isPaid) d.isPaid = true;
                    if (dateInfo.explicitPeriod && !d.explicitPeriod) d.dueDate = dateInfo.dueDate;
                    multiDrafts.push(d);
                }
            }
            if (multiDrafts.length >= 2) {
                return await executeCreateItems(multiDrafts);
            }
        }

        const singleDraft = parseSingleDraft(trimmed, targetYear, targetMonth);
        if (singleDraft.amount && singleDraft.amount > 0) {
            return await executeCreateItems([singleDraft]);
        }

        // Tutar yazılmamış ama açıkça "ekle" denmişse (örn: "elektrik faturası ekle")
        if (isExplicitAdd) {
            AssistantState.pendingAction = { type: 'awaiting_amount', draft: singleDraft };
            return {
                text: `Tabii! **${singleDraft.title}** için tutar ne kadar olsun? *(Örn: "850 TL" yazabilirsiniz)*`
            };
        }

        // 12. Akıllı Yedek Cevap (Fallback)
        // Kullanıcının yazdığı cümle mevcut bir kayıtla eşleşiyorsa bilgi ver
        const fallbackMatches = findMatchingTransactions(norm, periodList);
        if (fallbackMatches.length > 0) {
            return buildListResponse(`${periodName} İlgili Kayıtlar`, fallbackMatches, true);
        }

        return {
            text: `Tam olarak ne yapmak istediğinizi anlayamadım 🤔 İsterseniz şu şekillerde yazabilirsiniz:\n• *"Elektrik faturası 850 TL ekle"*\n• *"Su faturasını ödendi yap"*\n• *"Bu ay durumum ne?"* veya *"Kalan borçlarım neler?"*`
        };
    }

    // ==================== ARAYÜZ & SOHBET YÖNETİMİ ====================

    function formatRichText(text) {
        if (!text) return '';
        // Güvenli HTML kaçışı sonrası **kalın**, *italik* ve satır sonu desteği
        let safe = escapeHtml(text);
        safe = safe.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
        safe = safe.replace(/\*(.+?)\*/g, '<em>$1</em>');
        safe = safe.replace(/\n/g, '<br>');
        return safe;
    }

    function saveHistory() {
        try {
            const trimmed = AssistantState.messages.slice(-MAX_STORED_MESSAGES);
            localStorage.setItem(HISTORY_KEY, JSON.stringify(trimmed));
        } catch (e) {
            // Depolama doluysa sessizce yoksay
        }
    }

    function loadHistory() {
        try {
            const raw = localStorage.getItem(HISTORY_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                    AssistantState.messages = parsed;
                    return;
                }
            }
        } catch (e) {
            // Yoksay
        }
        AssistantState.messages = [];
    }

    function addWelcomeIfEmpty() {
        if (AssistantState.messages.length > 0) return;
        const p = getActivePeriod();
        const pName = `${MONTHS_TR[p.month - 1]} ${p.year}`;
        AssistantState.messages.push({
            role: 'assistant',
            text: `Merhaba! Ben **Akıllı Finans Asistanınız**. ✨\nŞu an **${pName}** dönemindeyiz. Yazdıklarınızı doğrudan defterinize uygulayabilirim:\n\n• *"Elektrik faturası 850 TL ekle"*\n• *"Su 300 ve internet 500 TL ekle"*\n• *"Su faturasını ödendi yap"*\n• *"Bu ay durumum ne?"*`,
            extraHtml: '',
            time: getTimeStr()
        });
    }

    function updatePeriodBadge() {
        const el = document.getElementById('assistantPeriodBadge');
        if (!el) return;
        const p = getActivePeriod();
        el.textContent = `Aktif Dönem: ${MONTHS_TR[p.month - 1]} ${p.year} • Çevrimdışı`;
    }

    function renderMessages() {
        const container = document.getElementById('assistantMessages');
        if (!container) return;

        container.innerHTML = '';
        AssistantState.messages.forEach(msg => {
            const row = document.createElement('div');
            row.className = `msg-row ${msg.role === 'user' ? 'user' : 'assistant'}`;

            if (msg.role === 'assistant') {
                row.innerHTML = `
                    <div class="msg-avatar"><i data-lucide="sparkles"></i></div>
                    <div class="msg-bubble">
                        <div>${formatRichText(msg.text)}</div>
                        ${msg.extraHtml || ''}
                        <span class="msg-time">${escapeHtml(msg.time || '')}</span>
                    </div>
                `;
            } else {
                row.innerHTML = `
                    <div class="msg-bubble">
                        <div>${formatRichText(msg.text)}</div>
                        <span class="msg-time">${escapeHtml(msg.time || '')}</span>
                    </div>
                `;
            }

            container.appendChild(row);
        });

        container.scrollTop = container.scrollHeight;
        if (window.lucide) window.lucide.createIcons();
    }

    function showTypingIndicator() {
        const container = document.getElementById('assistantMessages');
        if (!container) return null;
        const row = document.createElement('div');
        row.className = 'msg-row assistant';
        row.id = 'assistantTypingRow';
        row.innerHTML = `
            <div class="msg-avatar"><i data-lucide="sparkles"></i></div>
            <div class="msg-bubble">
                <div class="assistant-typing-dots">
                    <span></span><span></span><span></span>
                </div>
            </div>
        `;
        container.appendChild(row);
        container.scrollTop = container.scrollHeight;
        if (window.lucide) window.lucide.createIcons();
        return row;
    }

    function removeTypingIndicator() {
        const el = document.getElementById('assistantTypingRow');
        if (el) el.remove();
    }

    async function sendPrompt(text) {
        const clean = (text || '').trim();
        if (!clean || AssistantState.isBusy) return;

        AssistantState.isBusy = true;
        AssistantState.messages.push({
            role: 'user',
            text: clean,
            time: getTimeStr()
        });
        saveHistory();
        renderMessages();

        const typingRow = showTypingIndicator();

        // Yapay zeka gibi doğal kısa düşünme hissi (240ms)
        await new Promise(res => setTimeout(res, 240));

        let reply = null;
        try {
            reply = await processUserMessage(clean);
        } catch (err) {
            console.error('Asistan işleme hatası:', err);
            reply = { text: `İşlem sırasında beklenmedik bir durum oluştu: ${escapeHtml(err.message)}` };
        }

        if (typingRow) removeTypingIndicator();

        if (reply) {
            AssistantState.messages.push({
                role: 'assistant',
                text: reply.text || '',
                extraHtml: reply.extraHtml || '',
                time: getTimeStr()
            });
            saveHistory();
            renderMessages();
        }

        AssistantState.isBusy = false;
    }

    function clearConversation(reRender = true) {
        AssistantState.messages = [];
        AssistantState.pendingAction = null;
        localStorage.removeItem(HISTORY_KEY);
        if (reRender) {
            addWelcomeIfEmpty();
            saveHistory();
            renderMessages();
        }
    }

    async function handleInlineButtonAction(btn) {
        const action = btn.getAttribute('data-ai-action');
        if (!action) return;

        if (action === 'inspect') {
            const id = btn.getAttribute('data-tx-id');
            const tx = getTransactions().find(t => t.id === id);
            if (tx && bridge()) {
                bridge().openDetailModal(tx);
            }
            return;
        }

        if (action === 'go-tab') {
            const tab = btn.getAttribute('data-tab');
            if (tab && bridge()) bridge().switchTab(tab);
            return;
        }

        if (action === 'quick-pay') {
            const id = btn.getAttribute('data-tx-id');
            const tx = getTransactions().find(t => t.id === id);
            if (!tx) return;
            const res = await runOperationOnTargets('mark_paid', [tx]);
            AssistantState.messages.push({
                role: 'assistant',
                text: res.text,
                extraHtml: res.extraHtml || '',
                time: getTimeStr()
            });
            saveHistory();
            renderMessages();
            return;
        }

        if (action === 'undo') {
            const res = await applyUndo();
            AssistantState.messages.push({
                role: 'assistant',
                text: res.text,
                time: getTimeStr()
            });
            saveHistory();
            renderMessages();
            return;
        }

        if (action === 'confirm-yes') {
            await sendPrompt('Evet');
            return;
        }

        if (action === 'confirm-no') {
            await sendPrompt('İptal');
            return;
        }

        if (action === 'pick-index') {
            const idx = btn.getAttribute('data-pick-idx');
            if (idx) await sendPrompt(idx);
            return;
        }

        if (action === 'pick-all') {
            await sendPrompt('Hepsi');
        }
    }

    function initAssistant() {
        if (AssistantState.initialized) return;
        AssistantState.initialized = true;

        loadHistory();
        addWelcomeIfEmpty();
        updatePeriodBadge();
        renderMessages();

        const input = document.getElementById('assistantInput');
        const sendBtn = document.getElementById('btnAssistantSend');
        const clearBtn = document.getElementById('btnAssistantClear');
        const chipsBox = document.getElementById('assistantQuickChips');
        const messagesBox = document.getElementById('assistantMessages');

        if (input) {
            input.addEventListener('input', () => {
                input.style.height = 'auto';
                input.style.height = Math.min(input.scrollHeight, 110) + 'px';
            });

            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    const val = input.value;
                    input.value = '';
                    input.style.height = 'auto';
                    sendPrompt(val);
                }
            });
        }

        if (sendBtn && input) {
            sendBtn.addEventListener('click', () => {
                const val = input.value;
                input.value = '';
                input.style.height = 'auto';
                sendPrompt(val);
                input.focus();
            });
        }

        if (clearBtn) {
            clearBtn.addEventListener('click', () => {
                clearConversation(true);
            });
        }

        if (chipsBox) {
            chipsBox.addEventListener('click', (e) => {
                const chip = e.target.closest('.assistant-chip');
                if (!chip) return;
                const prompt = chip.getAttribute('data-prompt');
                if (prompt) sendPrompt(prompt);
            });
        }

        if (messagesBox) {
            messagesBox.addEventListener('click', (e) => {
                const target = e.target.closest('[data-ai-action]');
                if (target) {
                    handleInlineButtonAction(target);
                }
            });
        }
    }

    window.Assistant = {
        init: initAssistant,
        onTabOpen: () => {
            initAssistant();
            updatePeriodBadge();
            const container = document.getElementById('assistantMessages');
            if (container) container.scrollTop = container.scrollHeight;
            if (window.lucide) window.lucide.createIcons();
        },
        onDataChanged: () => {
            updatePeriodBadge();
        }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initAssistant);
    } else {
        initAssistant();
    }
})();
