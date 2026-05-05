// ─────────────────────────────────────────────
// VoiceEngine: multi-provider TTS abstraction
// ─────────────────────────────────────────────
class VoiceEngine {
    constructor() {
        this.provider = localStorage.getItem('voiceProvider') || 'browser';
        this.voiceId = localStorage.getItem('voiceId') || '';
        this.browserVoiceURI = localStorage.getItem('browserVoiceURI') || '';
        this.apiKeys = JSON.parse(localStorage.getItem('ttsApiKeys') || '{}');
        this.voices = [];
        this._audio = null;

        if ('speechSynthesis' in window) {
            speechSynthesis.getVoices();
            speechSynthesis.addEventListener('voiceschanged', () => {
                this.voices = speechSynthesis.getVoices();
            });
            this.voices = speechSynthesis.getVoices();
        }
    }

    saveConfig() {
        localStorage.setItem('voiceProvider', this.provider);
        localStorage.setItem('voiceId', this.voiceId);
        localStorage.setItem('browserVoiceURI', this.browserVoiceURI);
        localStorage.setItem('ttsApiKeys', JSON.stringify(this.apiKeys));
    }

    setApiKey(provider, key) {
        this.apiKeys[provider] = key;
        this.saveConfig();
    }

    cancel() {
        if ('speechSynthesis' in window) speechSynthesis.cancel();
        if (this._audio) {
            this._audio.pause();
            this._audio = null;
        }
    }

    async speak(text, volume = 1) {
        switch (this.provider) {
            case 'browser': return this._speakBrowser(text, volume);
            case 'openai': return this._speakOpenAI(text, volume);
            case 'elevenlabs': return this._speakElevenLabs(text, volume);
            default: return this._speakBrowser(text, volume);
        }
    }

    _speakBrowser(text, volume) {
        return new Promise((resolve, reject) => {
            if (!('speechSynthesis' in window)) {
                reject(new Error('浏览器不支持语音合成'));
                return;
            }
            speechSynthesis.cancel();
            const utterance = new SpeechSynthesisUtterance(text);
            utterance.lang = 'zh-CN';
            utterance.rate = 0.92;
            utterance.pitch = 1;
            utterance.volume = volume;

            if (this.browserVoiceURI) {
                const v = this.voices.find(voice => voice.voiceURI === this.browserVoiceURI);
                if (v) utterance.voice = v;
            }
            if (!utterance.voice) {
                const fallback = this.voices.find(v => v.lang.includes('zh') || v.lang.includes('cmn'));
                if (fallback) utterance.voice = fallback;
            }

            utterance.onend = resolve;
            utterance.onerror = (e) => reject(e);
            speechSynthesis.speak(utterance);
        });
    }

    async _speakOpenAI(text, volume) {
        const key = this.apiKeys.openai;
        if (!key) throw new Error('请填写 OpenAI API Key');

        const response = await fetch('https://api.openai.com/v1/audio/speech', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${key}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                model: 'tts-1',
                input: text,
                voice: this.voiceId || 'alloy'
            })
        });
        if (!response.ok) {
            const err = await response.text();
            throw new Error(`OpenAI TTS 错误: ${err}`);
        }
        const blob = await response.blob();
        await this._playAudioBlob(blob, volume);
    }

    async _speakElevenLabs(text, volume) {
        const key = this.apiKeys.elevenlabs;
        if (!key) throw new Error('请填写 ElevenLabs API Key');

        const voiceId = this.voiceId || '21m00Tcm4TlvDq8ikWAM';
        const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
            method: 'POST',
            headers: {
                'xi-api-key': key,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                text: text,
                model_id: 'eleven_multilingual_v2',
                voice_settings: { stability: 0.5, similarity_boost: 0.75 }
            })
        });
        if (!response.ok) {
            const err = await response.text();
            throw new Error(`ElevenLabs 错误: ${err}`);
        }
        const blob = await response.blob();
        await this._playAudioBlob(blob, volume);
    }

    _playAudioBlob(blob, volume) {
        return new Promise((resolve, reject) => {
            const url = URL.createObjectURL(blob);
            this._audio = new Audio(url);
            this._audio.volume = volume;
            this._audio.onended = () => { URL.revokeObjectURL(url); resolve(); };
            this._audio.onerror = (e) => reject(e);
            this._audio.play().catch(reject);
        });
    }
}

// ─────────────────────────────────────────────
// TimeAnnouncer
// ─────────────────────────────────────────────
class TimeAnnouncer {
    constructor() {
        this.intervalMinutes = 3;
        this.isRunning = false;
        this.timer = null;
        this.nextAnnounceTime = null;
        this.countdownInterval = null;
        this.volume = 1;
        this.contentType = 'time';
        this.customText = '';
        this.voiceEngine = new VoiceEngine();

        this.initElements();
        this.bindEvents();
        this.updateTime();
        this.initTheme();
        this.initVoiceModal();

        setInterval(() => this.updateTime(), 1000);
    }

    initElements() {
        this.currentTimeEl = document.getElementById('current-time');
        this.currentDateEl = document.getElementById('current-date');

        this.intervalSlider = document.getElementById('interval-slider');
        this.intervalNumber = document.getElementById('interval-number');
        this.intervalPresets = document.getElementById('interval-presets');

        this.volumeSlider = document.getElementById('volume-slider');
        this.volumeNumber = document.getElementById('volume-number');
        this.volumeIcon = document.getElementById('volume-icon');

        this.contentSegment = document.getElementById('content-segment');
        this.customMessageInput = document.getElementById('custom-message');

        this.statusBlock = document.getElementById('status-block');
        this.statusText = document.getElementById('status-text');
        this.countdownEl = document.getElementById('countdown');
        this.waveform = document.getElementById('waveform');

        this.startBtn = document.getElementById('start-btn');
        this.stopBtn = document.getElementById('stop-btn');
        this.voiceBtn = document.getElementById('voice-btn');

        this.themeToggle = document.getElementById('theme-toggle');
        this.themeIcon = this.themeToggle.querySelector('.theme-icon');
    }

    bindEvents() {
        this.intervalSlider.addEventListener('input', (e) => {
            this.intervalMinutes = parseInt(e.target.value, 10);
            this.intervalNumber.textContent = this.intervalMinutes;
            this.updateSliderFill(this.intervalSlider);
            this.updatePresetActive();
            if (this.isRunning) this.scheduleNextAnnouncement();
        });

        this.volumeSlider.addEventListener('input', (e) => {
            this.volume = parseInt(e.target.value, 10) / 100;
            this.volumeNumber.textContent = e.target.value;
            this.updateVolumeIcon();
            this.updateSliderFill(this.volumeSlider);
        });

        this.intervalPresets.querySelectorAll('.preset-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const val = parseInt(btn.dataset.value, 10);
                this.intervalSlider.value = val;
                this.intervalMinutes = val;
                this.intervalNumber.textContent = val;
                this.updateSliderFill(this.intervalSlider);
                this.updatePresetActive();
                if (this.isRunning) this.scheduleNextAnnouncement();
            });
        });

        this.contentSegment.querySelectorAll('.segment-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                this.contentSegment.querySelectorAll('.segment-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                this.contentType = btn.dataset.content;
                this.customMessageInput.classList.toggle('hidden', this.contentType !== 'custom');
            });
        });

        this.customMessageInput.addEventListener('input', (e) => {
            this.customText = e.target.value;
        });

        this.startBtn.addEventListener('click', () => this.start());
        this.stopBtn.addEventListener('click', () => this.stop());
        this.voiceBtn.addEventListener('click', () => this.openVoiceModal());
        this.themeToggle.addEventListener('click', () => this.toggleTheme());

        this.updateSliderFill(this.intervalSlider);
        this.updateSliderFill(this.volumeSlider);
        this.updatePresetActive();
        this.updateVolumeIcon();
    }

    // ───── Slider visual fill ─────
    updateSliderFill(slider) {
        const min = parseFloat(slider.min) || 0;
        const max = parseFloat(slider.max) || 100;
        const val = parseFloat(slider.value);
        const percent = ((val - min) / (max - min)) * 100;
        slider.style.backgroundSize = `${percent}% 100%`;
    }

    updatePresetActive() {
        const val = this.intervalMinutes;
        this.intervalPresets.querySelectorAll('.preset-btn').forEach(btn => {
            btn.classList.toggle('active', parseInt(btn.dataset.value, 10) === val);
        });
    }

    updateVolumeIcon() {
        const v = this.volumeSlider.value;
        if (v == 0) this.volumeIcon.textContent = '🔇';
        else if (v < 40) this.volumeIcon.textContent = '🔈';
        else if (v < 70) this.volumeIcon.textContent = '🔉';
        else this.volumeIcon.textContent = '🔊';
    }

    // ───── Theme ─────
    initTheme() {
        const saved = localStorage.getItem('darkMode');
        if (saved === 'true') {
            document.body.classList.add('dark-mode');
            this.themeIcon.textContent = '☀️';
        }
    }

    toggleTheme() {
        const isDark = document.body.classList.toggle('dark-mode');
        this.themeIcon.textContent = isDark ? '☀️' : '🌙';
        localStorage.setItem('darkMode', String(isDark));
    }

    // ───── Time formatting ─────
    formatTimeForSpeech(date) {
        const hours = date.getHours();
        const minutes = date.getMinutes();
        const period = hours < 12 ? '上午' : '下午';
        const displayHours = hours <= 12 ? hours : hours - 12;
        if (minutes === 0) return `${period}${displayHours}点整`;
        if (minutes < 10) return `${period}${displayHours}点零${minutes}分`;
        return `${period}${displayHours}点${minutes}分`;
    }

    formatDateForSpeech(date) {
        const month = date.getMonth() + 1;
        const day = date.getDate();
        const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
        const weekday = weekdays[date.getDay()];
        return `${month}月${day}日 ${weekday}`;
    }

    buildAnnounceText() {
        const now = new Date();
        const timeText = this.formatTimeForSpeech(now);
        if (this.contentType === 'time') {
            return `现在时间,${timeText}`;
        }
        if (this.contentType === 'datetime') {
            return `今天是${this.formatDateForSpeech(now)},现在时间,${timeText}`;
        }
        const custom = this.customText.trim() || '现在时间,{time}';
        return custom.replace(/\{time\}/gi, timeText);
    }

    async speak(text) {
        try {
            await this.voiceEngine.speak(text, this.volume);
        } catch (err) {
            console.error('语音播放失败:', err);
            // Fallback to browser TTS
            if (this.voiceEngine.provider !== 'browser' && 'speechSynthesis' in window) {
                speechSynthesis.cancel();
                const u = new SpeechSynthesisUtterance(text);
                u.lang = 'zh-CN'; u.rate = 0.92; u.pitch = 1; u.volume = this.volume;
                speechSynthesis.speak(u);
            }
        }
    }

    announceTime() {
        this.speak(this.buildAnnounceText());
    }

    updateTime() {
        const now = new Date();
        this.currentTimeEl.textContent =
            `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        this.currentDateEl.textContent =
            now.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
    }

    // ───── Start / Stop ─────
    start() {
        this.isRunning = true;
        this.startBtn.disabled = true;
        this.stopBtn.disabled = false;
        this.intervalSlider.disabled = true;

        this.statusText.textContent = '播报中';
        this.statusBlock.classList.add('active');
        this.waveform.classList.add('active');
        this.countdownEl.classList.remove('hidden');

        this.announceTime();
        this.scheduleNextAnnouncement();
    }

    stop() {
        this.isRunning = false;
        this.startBtn.disabled = false;
        this.stopBtn.disabled = true;
        this.intervalSlider.disabled = false;

        this.statusText.textContent = '已停止';
        this.statusBlock.classList.remove('active');
        this.waveform.classList.remove('active');
        this.countdownEl.classList.add('hidden');

        if (this.timer) { clearTimeout(this.timer); this.timer = null; }
        if (this.countdownInterval) { clearInterval(this.countdownInterval); this.countdownInterval = null; }
        this.voiceEngine.cancel();
    }

    scheduleNextAnnouncement() {
        if (this.timer) clearTimeout(this.timer);
        if (this.countdownInterval) clearInterval(this.countdownInterval);

        const nextTime = new Date(Date.now() + this.intervalMinutes * 60 * 1000);
        this.nextAnnounceTime = nextTime;

        this.timer = setTimeout(() => {
            this.announceTime();
            this.scheduleNextAnnouncement();
        }, this.intervalMinutes * 60 * 1000);

        this.startCountdown();
    }

    startCountdown() {
        this.updateCountdown();
        this.countdownInterval = setInterval(() => this.updateCountdown(), 1000);
    }

    updateCountdown() {
        if (!this.nextAnnounceTime) return;
        const diff = this.nextAnnounceTime - Date.now();
        if (diff <= 0) {
            this.countdownEl.textContent = '即将播报...';
            return;
        }
        const minutes = Math.floor(diff / 60000);
        const seconds = Math.floor((diff % 60000) / 1000);
        this.countdownEl.textContent = minutes > 0
            ? `下次播报: ${minutes}分${seconds}秒后`
            : `下次播报: ${seconds}秒后`;
    }

    // ─────────────────────────────────────────────
    // Voice Selection Modal
    // ─────────────────────────────────────────────
    initVoiceModal() {
        this.voiceModal = document.getElementById('voice-modal');
        this.modalBackdrop = document.getElementById('voice-modal-backdrop');
        this.modalClose = document.getElementById('modal-close');
        this.providerTabs = document.getElementById('provider-tabs');
        this.previewBtn = document.getElementById('preview-voice');
        this.saveVoiceBtn = document.getElementById('save-voice');

        this.openaiKeyInput = document.getElementById('openai-key');
        this.elevenlabsKeyInput = document.getElementById('elevenlabs-key');
        this.elevenlabsCustomId = document.getElementById('elevenlabs-custom-id');
        this.elevenlabsCustomSection = document.getElementById('elevenlabs-custom-section');
        this.browserVoiceList = document.getElementById('browser-voice-list');

        // Load saved API keys
        if (this.voiceEngine.apiKeys.openai) this.openaiKeyInput.value = this.voiceEngine.apiKeys.openai;
        if (this.voiceEngine.apiKeys.elevenlabs) this.elevenlabsKeyInput.value = this.voiceEngine.apiKeys.elevenlabs;
        if (this.voiceEngine.voiceId) this.elevenlabsCustomId.value = this.voiceEngine.voiceId;

        // Modal open/close
        this.modalClose.addEventListener('click', () => this.closeVoiceModal());
        this.modalBackdrop.addEventListener('click', () => this.closeVoiceModal());

        // Provider tabs
        this.providerTabs.querySelectorAll('.provider-tab').forEach(tab => {
            tab.addEventListener('click', () => {
                this.providerTabs.querySelectorAll('.provider-tab').forEach(t => t.classList.remove('active'));
                tab.classList.add('active');
                const provider = tab.dataset.provider;
                document.querySelectorAll('.provider-panel').forEach(p => {
                    p.classList.toggle('active', p.dataset.provider === provider);
                });
            });
        });

        // API key inputs
        this.openaiKeyInput.addEventListener('change', () => {
            this.voiceEngine.setApiKey('openai', this.openaiKeyInput.value.trim());
        });
        this.elevenlabsKeyInput.addEventListener('change', () => {
            this.voiceEngine.setApiKey('elevenlabs', this.elevenlabsKeyInput.value.trim());
        });

        // Voice card selection (OpenAI / ElevenLabs preset cards)
        document.querySelectorAll('.voice-list').forEach(list => {
            list.addEventListener('click', (e) => {
                const card = e.target.closest('.voice-card');
                if (!card) return;
                list.querySelectorAll('.voice-card').forEach(c => c.classList.remove('active'));
                card.classList.add('active');

                // Show/hide custom ID input for ElevenLabs
                if (list.id === 'elevenlabs-voice-list' && card.dataset.voice === 'custom') {
                    this.elevenlabsCustomSection.classList.remove('hidden');
                } else if (list.id === 'elevenlabs-voice-list') {
                    this.elevenlabsCustomSection.classList.add('hidden');
                }
            });
        });

        // Preview & Save
        this.previewBtn.addEventListener('click', () => this.previewVoice());
        this.saveVoiceBtn.addEventListener('click', () => this.saveVoiceSelection());

        // Build browser voice list when voices are ready
        if ('speechSynthesis' in window) {
            const buildBrowserVoices = () => {
                this.voiceEngine.voices = speechSynthesis.getVoices();
                this.renderBrowserVoices();
            };
            if (speechSynthesis.getVoices().length > 0) buildBrowserVoices();
            speechSynthesis.addEventListener('voiceschanged', buildBrowserVoices);
        }
    }

    renderBrowserVoices() {
        const voices = this.voiceEngine.voices;
        if (!voices || voices.length === 0) {
            this.browserVoiceList.innerHTML = '<p class="panel-desc">暂无可用的浏览器语音,请稍后再试。</p>';
            return;
        }
        // Group by language, prioritize Chinese
        const zhVoices = voices.filter(v => v.lang.includes('zh') || v.lang.includes('cmn') || v.lang.includes('CN'));
        const otherVoices = voices.filter(v => !v.lang.includes('zh') && !v.lang.includes('cmn') && !v.lang.includes('CN'));

        const mkCard = (voice) => {
            const isSelected = voice.voiceURI === this.voiceEngine.browserVoiceURI;
            return `
                <button type="button" class="voice-card ${isSelected ? 'active' : ''}"
                        data-uri="${voice.voiceURI}" data-lang="${voice.lang}"
                        title="${voice.name} — ${voice.lang}">
                    <span class="voice-name">${voice.name}</span>
                    <span class="voice-tag">${voice.lang}</span>
                </button>
            `;
        };

        let html = '';
        if (zhVoices.length > 0) {
            html += '<p class="panel-desc" style="margin-bottom:8px">🇨🇳 中文 / Chinese</p>';
            html += zhVoices.map(mkCard).join('');
        }
        if (otherVoices.length > 0) {
            html += '<p class="panel-desc" style="margin-top:14px;margin-bottom:8px">🌍 其他语言 / Other</p>';
            html += otherVoices.slice(0, 8).map(mkCard).join('');
            if (otherVoices.length > 8) {
                html += '<p class="panel-desc" style="margin-top:6px">还有 ' + (otherVoices.length - 8) + ' 个语音...</p>';
            }
        }
        this.browserVoiceList.innerHTML = html;

        // Re-bind click for browser cards
        this.browserVoiceList.querySelectorAll('.voice-card').forEach(card => {
            card.addEventListener('click', () => {
                this.browserVoiceList.querySelectorAll('.voice-card').forEach(c => c.classList.remove('active'));
                card.classList.add('active');
            });
        });
    }

    openVoiceModal() {
        this.voiceModal.classList.remove('hidden');
        document.body.style.overflow = 'hidden';

        // Sync UI with current config
        const provider = this.voiceEngine.provider;
        this.providerTabs.querySelectorAll('.provider-tab').forEach(t => {
            t.classList.toggle('active', t.dataset.provider === provider);
        });
        document.querySelectorAll('.provider-panel').forEach(p => {
            p.classList.toggle('active', p.dataset.provider === provider);
        });

        // Highlight current voice in lists
        this._syncVoiceSelectionUI();
    }

    _syncVoiceSelectionUI() {
        const p = this.voiceEngine.provider;
        const vid = this.voiceEngine.voiceId;

        // OpenAI
        document.querySelectorAll('#openai-voice-list .voice-card').forEach(c => {
            c.classList.toggle('active', c.dataset.voice === vid);
        });

        // ElevenLabs
        const isCustom = vid && !Array.from(document.querySelectorAll('#elevenlabs-voice-list .voice-card')).some(
            c => c.dataset.voice === vid
        );
        document.querySelectorAll('#elevenlabs-voice-list .voice-card').forEach(c => {
            if (c.dataset.voice === 'custom') {
                c.classList.toggle('active', isCustom);
            } else {
                c.classList.toggle('active', c.dataset.voice === vid);
            }
        });
        this.elevenlabsCustomSection.classList.toggle('hidden', !isCustom);
        if (isCustom) this.elevenlabsCustomId.value = vid;

        // Browser
        this.browserVoiceList.querySelectorAll('.voice-card').forEach(c => {
            c.classList.toggle('active', c.dataset.uri === this.voiceEngine.browserVoiceURI);
        });
    }

    closeVoiceModal() {
        this.voiceModal.classList.add('hidden');
        document.body.style.overflow = '';
    }

    async previewVoice() {
        const provider = this.providerTabs.querySelector('.provider-tab.active').dataset.provider;
        let previewText = '语音测试成功,我能正常播报时间';

        // Temporarily apply selection for preview
        const prevProvider = this.voiceEngine.provider;
        const prevVoiceId = this.voiceEngine.voiceId;
        const prevBrowserURI = this.voiceEngine.browserVoiceURI;

        this._applySelectionFromUI(provider);

        try {
            this.previewBtn.disabled = true;
            this.previewBtn.innerHTML = '<span class="btn-icon">⏳</span> 播放中...';
            await this.voiceEngine.speak(previewText, this.volume);
        } catch (err) {
            alert('试听失败: ' + err.message);
        } finally {
            this.previewBtn.disabled = false;
            this.previewBtn.innerHTML = '<span class="btn-icon">🔊</span> 试听';
            // Restore previous selection until saved
            this.voiceEngine.provider = prevProvider;
            this.voiceEngine.voiceId = prevVoiceId;
            this.voiceEngine.browserVoiceURI = prevBrowserURI;
        }
    }

    saveVoiceSelection() {
        const provider = this.providerTabs.querySelector('.provider-tab.active').dataset.provider;
        this._applySelectionFromUI(provider);
        this.voiceEngine.saveConfig();
        this.closeVoiceModal();
    }

    _applySelectionFromUI(provider) {
        this.voiceEngine.provider = provider;

        if (provider === 'browser') {
            const active = this.browserVoiceList.querySelector('.voice-card.active');
            if (active) this.voiceEngine.browserVoiceURI = active.dataset.uri;
        }
        if (provider === 'openai') {
            const active = document.querySelector('#openai-voice-list .voice-card.active');
            this.voiceEngine.voiceId = active ? active.dataset.voice : 'alloy';
        }
        if (provider === 'elevenlabs') {
            const active = document.querySelector('#elevenlabs-voice-list .voice-card.active');
            if (active && active.dataset.voice === 'custom') {
                this.voiceEngine.voiceId = this.elevenlabsCustomId.value.trim();
            } else {
                this.voiceEngine.voiceId = active ? active.dataset.voice : '21m00Tcm4TlvDq8ikWAM';
            }
        }
        if (provider === 'xunfei') {
            // iFlytek requires backend proxy; keep provider but show info
            this.voiceEngine.voiceId = '';
        }
    }
}

document.addEventListener('DOMContentLoaded', () => {
    new TimeAnnouncer();
});
