(function() {
    const socket = io();

    let currentContactId = null;        // id открытого чата
    let friends = [];                   // список принятых друзей
    let requests = [];                  // входящие запросы
    let messages = {};                  // кэш сообщений по contactId

    // ---- Уведомления ----
    if ("Notification" in window) {
        if (Notification.permission !== "granted" && Notification.permission !== "denied") {
            Notification.requestPermission();
        }
    }

    function showNotification(title, body) {
        if ("Notification" in window && Notification.permission === "granted") {
            // Можно добавить проверку на активность вкладки:
            // if (document.visibilityState === "visible") return; // не показывать, если вкладка активна
            new Notification(title, { body });
        }
    }

    // DOM элементы
    const contactsSidebar = document.getElementById('contactsSidebar');
    const chatArea = document.getElementById('chatArea');
    const contactsListEl = document.getElementById('contactsList');
    const requestsListEl = document.getElementById('requestsList');
    const searchResultsEl = document.getElementById('searchResults');
    const messagesContainer = document.getElementById('messagesContainer');
    const currentContactNameEl = document.getElementById('currentContactName');
    const messageInput = document.getElementById('messageInput');
    const sendButton = document.getElementById('sendButton');
    const backButton = document.getElementById('backButton');
    const logoutBtn = document.getElementById('logoutBtn');
    const requestsBadge = document.getElementById('requestsBadge');

    // Элементы табов
    const tabBtns = document.querySelectorAll('.tab-btn');
    const tabPanes = document.querySelectorAll('.tab-pane');
    const searchInput = document.getElementById('searchInput');
    const searchBtn = document.getElementById('searchBtn');

    // ---- Переключение вкладок ----
    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const tab = btn.dataset.tab;
            tabBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            tabPanes.forEach(pane => pane.classList.remove('active'));
            document.getElementById(`tab${tab.charAt(0).toUpperCase() + tab.slice(1)}`).classList.add('active');
        });
    });

    // ---- Загрузка данных при старте ----
    loadFriends();
    loadRequests();

    function loadFriends() {
        fetch('/api/friends')
            .then(res => res.json())
            .then(data => {
                friends = data;
                renderFriends();
            });
    }

    function loadRequests() {
        fetch('/api/friends/requests')
            .then(res => res.json())
            .then(data => {
                requests = data;
                renderRequests();
                requestsBadge.textContent = requests.length;
                if (requests.length === 0) requestsBadge.style.display = 'none';
                else requestsBadge.style.display = 'inline';
            });
    }

    function renderFriends() {
        contactsListEl.innerHTML = '';
        friends.forEach(friend => {
            const li = document.createElement('li');
            li.className = `contact-item ${friend.id === currentContactId ? 'active' : ''}`;
            li.dataset.id = friend.id;
            li.innerHTML = `
                <div class="contact-avatar">${friend.username.charAt(0).toUpperCase()}</div>
                <div class="contact-info">
                    <div class="contact-name">${friend.username}</div>
                    <div class="contact-preview">${getLastMessagePreview(friend.id)}</div>
                </div>
            `;
            li.addEventListener('click', () => selectContact(friend.id, friend.username));
            contactsListEl.appendChild(li);
        });
    }

    function getLastMessagePreview(contactId) {
        if (!messages[contactId] || messages[contactId].length === 0) return 'Нет сообщений';
        const last = messages[contactId][messages[contactId].length - 1];
        const contact = friends.find(f => f.id === contactId) || { username: '?' };
        return last.sender_id === contactId ? `${contact.username}: ${last.content}` : `Вы: ${last.content}`;
    }

    function renderRequests() {
        requestsListEl.innerHTML = '';
        requests.forEach(req => {
            const li = document.createElement('li');
            li.className = 'request-item';
            li.innerHTML = `
                <div class="request-info">
                    <strong>${req.user.username}</strong> хочет добавить вас в друзья
                </div>
                <div class="request-actions">
                    <button class="accept-btn" data-id="${req.id}">✓ Принять</button>
                    <button class="reject-btn" data-id="${req.id}">✗ Отклонить</button>
                </div>
            `;
            li.querySelector('.accept-btn').addEventListener('click', () => acceptRequest(req.id));
            li.querySelector('.reject-btn').addEventListener('click', () => rejectRequest(req.id));
            requestsListEl.appendChild(li);
        });
    }

    // ---- Обработка запросов ----
    function acceptRequest(requestId) {
        fetch('/api/friends/accept', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({request_id: requestId})
        }).then(res => res.json()).then(() => {
            loadFriends();
            loadRequests();
        });
    }

    function rejectRequest(requestId) {
        fetch('/api/friends/reject', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({request_id: requestId})
        }).then(res => res.json()).then(() => {
            loadRequests();
        });
    }

    // ---- Поиск пользователей ----
    function searchUsers(query) {
        if (!query.trim()) {
            searchResultsEl.innerHTML = '';
            return;
        }
        fetch(`/api/friends/search?q=${encodeURIComponent(query)}`)
            .then(res => res.json())
            .then(users => {
                searchResultsEl.innerHTML = '';
                users.forEach(user => {
                    const li = document.createElement('li');
                    li.className = 'search-item';
                    li.innerHTML = `
                        <div class="contact-avatar">${user.username.charAt(0).toUpperCase()}</div>
                        <div class="contact-info">
                            <div class="contact-name">${user.username}</div>
                        </div>
                        <button class="add-friend" data-id="${user.id}">➕ Добавить</button>
                    `;
                    li.querySelector('.add-friend').addEventListener('click', () => sendFriendRequest(user.id));
                    searchResultsEl.appendChild(li);
                });
            });
    }

    function sendFriendRequest(friendId) {
        fetch('/api/friends/send', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({friend_id: friendId})
        }).then(res => res.json()).then(() => {
            alert('Запрос отправлен');
            // Очищаем поиск или показываем сообщение
            searchUsers(searchInput.value); // перезагрузим, чтобы убрать из списка
        });
    }

    searchBtn.addEventListener('click', () => searchUsers(searchInput.value));
    searchInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') searchUsers(searchInput.value);
    });

    // ---- Сообщения ----
    function selectContact(id, name) {
        if (id === currentContactId) return;
        currentContactId = id;
        currentContactNameEl.textContent = name;
        loadMessages(id);
        renderFriends(); // обновить активный класс
        if (window.innerWidth <= 768) {
            contactsSidebar.classList.add('hide');
        }
    }

    function loadMessages(contactId) {
        if (messages[contactId]) {
            renderMessages(contactId);
        } else {
            fetch(`/api/messages/${contactId}`)
                .then(res => res.json())
                .then(data => {
                    messages[contactId] = data;
                    renderMessages(contactId);
                });
        }
    }

    function renderMessages(contactId) {
        messagesContainer.innerHTML = '';
        const msgs = messages[contactId] || [];
        const contact = friends.find(f => f.id === contactId);
        if (!contact) return;

        msgs.forEach(msg => {
            const div = document.createElement('div');
            div.className = `message ${msg.sender_id === contactId ? 'incoming' : 'outgoing'}`;
            const senderSpan = document.createElement('div');
            senderSpan.className = 'sender-name';
            senderSpan.textContent = msg.sender_id === contactId ? contact.username : 'Вы';
            div.appendChild(senderSpan);
            div.appendChild(document.createTextNode(msg.content));
            messagesContainer.appendChild(div);
        });
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }

    sendButton.addEventListener('click', sendMessage);
    messageInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') sendMessage();
    });

    function sendMessage() {
        if (!currentContactId) {
            alert('Выберите контакт');
            return;
        }
        const text = messageInput.value.trim();
        if (!text) return;
        socket.emit('send_message', {
            receiver_id: currentContactId,
            content: text
        });
        messageInput.value = '';
    }

    socket.on('new_message', (msg) => {
        const otherId = msg.sender_id === currentContactId ? msg.sender_id : msg.receiver_id;
        if (!messages[otherId]) messages[otherId] = [];
        messages[otherId].push(msg);
        if (msg.sender_id === currentContactId || msg.receiver_id === currentContactId) {
            renderMessages(currentContactId);
        }
        renderFriends(); // обновить превью

        // ---- Уведомление о новом сообщении ----
        // Показываем, если сообщение от другого пользователя (входящее) и это не текущий открытый чат
        const sender = friends.find(f => f.id === msg.sender_id);
        if (sender && msg.sender_id !== currentContactId) {
            showNotification(sender.username, msg.content);
        }
    });

    // ---- Навигация назад на мобильных ----
    backButton.addEventListener('click', () => {
        contactsSidebar.classList.remove('hide');
    });

    logoutBtn.addEventListener('click', () => {
        window.location.href = '/logout';
    });

    // Адаптация при ресайзе
    window.addEventListener('resize', () => {
        if (window.innerWidth > 768) {
            contactsSidebar.classList.remove('hide');
        } else {
            if (currentContactId) contactsSidebar.classList.add('hide');
        }
    });

    if (window.innerWidth <= 768) {
        contactsSidebar.classList.remove('hide');
    }
})();