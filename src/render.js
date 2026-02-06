let themes = [];
let activeTheme = null;

// Gestione Progresso con Pulsante Chiudi
window.api.onProgress((data) => {
    const overlay = document.getElementById('progress-overlay');
    const fill = document.getElementById('progress-fill');
    const status = document.getElementById('progress-status');
    const closeBtn = document.getElementById('close-progress-btn');

    overlay.classList.remove('hidden');
    fill.style.width = data.percent + "%";
    status.innerText = data.status;

    if (data.status.includes("Errore")) {
        overlay.classList.add('error-state');
        closeBtn.classList.remove('hidden');
    } else {
        overlay.classList.remove('error-state');
        closeBtn.classList.add('hidden');
    }

    if (data.percent === 100) {
        setTimeout(() => overlay.classList.add('hidden'), 1500);
    }
});

document.getElementById('close-progress-btn').onclick = () => {
    document.getElementById('progress-overlay').classList.add('hidden');
};

async function initPicker() {
    const container = document.querySelector('.controls');
    if (!container) return;
    container.innerHTML = '';

    const config = await window.api.getTargets();
    const replacements = config.replacements || [];

    replacements.forEach(target => {
        const card = document.createElement('div');
        card.className = 'picker-card';
        card.innerHTML = `
            <label>${target.label}</label>
            <div id="picker-${target.id}"></div>
            <div class="hex-label" id="hex-${target.id}">#FFFFFF</div>
        `;
        container.appendChild(card);

        // Se il tema non ha questo colore, usa quello di default
        if (!activeTheme.colors[target.id]) {
            activeTheme.colors[target.id] = target.old_color;
        }

        const picker = new iro.ColorPicker(`#picker-${target.id}`, {
            width: 130,
            color: activeTheme.colors[target.id],
            layout: [{ component: iro.ui.Wheel }, { component: iro.ui.Slider, options: { sliderType: 'value' } }]
        });

        // Imposta valore iniziale hex
        document.getElementById(`hex-${target.id}`).innerText = activeTheme.colors[target.id].toUpperCase();

        picker.on('color:change', (color) => {
            const hex = color.hexString.toUpperCase();
            document.getElementById(`hex-${target.id}`).innerText = hex;
            activeTheme.colors[target.id] = hex;
            
            if (target.id === replacements[0].id) {
                document.getElementById('color-mask').style.backgroundColor = hex;
            }
        });
    });
}

function showView(id) {
    document.getElementById('landing-view').classList.add('hidden');
    document.getElementById('editor-view').classList.add('hidden');
    document.getElementById(id).classList.remove('hidden');
    if (id === 'editor-view') {
        document.getElementById('theme-title-display').innerText = activeTheme.name;
        initPicker();
    }
}

async function loadThemes() {
    themes = await window.api.getThemes();
    const list = document.getElementById('theme-list');
    list.innerHTML = '';
    
    themes.forEach((t, index) => {
        const div = document.createElement('div');
        div.className = 'theme-item';
        
        // Nome del tema
        const nameSpan = document.createElement('span');
        nameSpan.innerText = t.name;
        div.appendChild(nameSpan);

        // Tasto Elimina con SVG
        const delBtn = document.createElement('button');
        delBtn.className = 'delete-theme-btn';
        // SVG del cestino moderno
        delBtn.innerHTML = `
            <svg viewBox="0 0 24 24">
                <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>
            </svg>
        `;
        
        delBtn.onclick = (e) => {
            e.stopPropagation();
            deleteTheme(index);
        };
        div.appendChild(delBtn);

        div.onclick = () => { 
            activeTheme = t; 
            showView('editor-view'); 
        };
        
        list.appendChild(div);
    });
}

// La funzione deleteTheme rimane la stessa di prima
async function deleteTheme(index) {
    const themeName = themes[index].name;
    if (confirm(`Sei sicuro di voler eliminare il tema "${themeName}"?`)) {
        if (activeTheme === themes[index]) {
            showView('landing-view');
            activeTheme = null;
        }
        themes.splice(index, 1);
        await window.api.saveThemes(themes);
        await loadThemes();
    }
}


function setupEventListeners() {
    document.getElementById('new-theme-btn').onclick = () => {
    const modal = document.getElementById('name-modal');
    const input = document.getElementById('modal-name-input');
    
    input.value = ""; // Resetta input
    modal.classList.remove('hidden');
    input.focus(); // Porta il focus automaticamente sull'input
};

    document.getElementById('modal-submit-btn').onclick = async () => {
        const name = document.getElementById('modal-name-input').value.trim();
        if (!name) return;

        // Recuperiamo i target per popolare i colori di default
        const targetConfig = await window.api.getTargets();
        let defaultColors = {};
        targetConfig.replacements.forEach(r => {
            defaultColors[r.id] = r.old_color;
        });

        activeTheme = { name, colors: defaultColors };
        themes.push(activeTheme);
        await window.api.saveThemes(themes);
        await loadThemes();
        document.getElementById('name-modal').classList.add('hidden');
        showView('editor-view');
    };

    document.getElementById('save-btn').onclick = async () => {
        await window.api.saveThemes(themes);
        alert("Salvataggio completato!");
    };

    document.getElementById('apply-btn').onclick = async () => {
        const config = await window.api.getConfig();
        if(!config) return alert("Configura prima il file .asar");
        await window.api.applyTheme({ theme: activeTheme, asarPath: config.asarPath });
    };

    document.getElementById('select-btn').onclick = async () => {
        const config = await window.api.selectAsar();
        if (config) init();
    };
}

async function init() {
    setupEventListeners();
    const config = await window.api.getConfig();
    if (!config) {
        document.getElementById('setup-page').classList.remove('hidden');
        document.getElementById('main-app').classList.add('hidden');
    } else {
        document.getElementById('main-app').classList.remove('hidden');
        document.getElementById('setup-page').classList.add('hidden');
        await loadThemes();
    }
}

window.onload = init;