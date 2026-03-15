from flask import Flask, render_template, request, redirect, url_for, jsonify, session
from flask_socketio import SocketIO, emit, disconnect
from flask_login import LoginManager, UserMixin, login_user, login_required, logout_user, current_user
from database import db, User, Message, Friendship
import os

app = Flask(__name__)
app.config['SECRET_KEY'] = 'your-secret-key-change-in-production'
app.config['SQLALCHEMY_DATABASE_URI'] = 'sqlite:///messenger.db'
app.config['SQLALCHEMY_TRACK_MODIFICATIONS'] = False

db.init_app(app)
socketio = SocketIO(app, cors_allowed_origins="*", manage_session=False)
login_manager = LoginManager()
login_manager.init_app(app)
login_manager.login_view = 'login'

@login_manager.user_loader
def load_user(user_id):
    return User.query.get(int(user_id))

# Создание таблиц (если не существуют)
with app.app_context():
    db.create_all()

# Хранилище для связи sid -> user_id
user_sid_map = {}

# ---- HTTP маршруты ----
@app.route('/')
@login_required
def index():
    return render_template('index.html')

@app.route('/login', methods=['GET', 'POST'])
def login():
    if request.method == 'POST':
        username = request.form['username']
        password = request.form['password']
        user = User.query.filter_by(username=username).first()
        if user and user.check_password(password):
            login_user(user)
            return redirect(url_for('index'))
        return render_template('login.html', error='Неверное имя или пароль')
    return render_template('login.html')

@app.route('/register', methods=['GET', 'POST'])
def register():
    if request.method == 'POST':
        username = request.form['username']
        password = request.form['password']
        if User.query.filter_by(username=username).first():
            return render_template('register.html', error='Имя уже занято')
        user = User(username=username)
        user.set_password(password)
        db.session.add(user)
        db.session.commit()
        login_user(user)
        return redirect(url_for('index'))
    return render_template('register.html')

@app.route('/logout')
@login_required
def logout():
    logout_user()
    return redirect(url_for('login'))

# ---- API для друзей ----
@app.route('/api/friends')
@login_required
def get_friends():
    """Возвращает список друзей (принятых) текущего пользователя"""
    sent = Friendship.query.filter_by(user_id=current_user.id, status='accepted').all()
    received = Friendship.query.filter_by(friend_id=current_user.id, status='accepted').all()
    friend_ids = {f.friend_id for f in sent} | {f.user_id for f in received}
    friends = User.query.filter(User.id.in_(friend_ids)).all()
    return jsonify([f.to_dict() for f in friends])

@app.route('/api/friends/requests')
@login_required
def get_friend_requests():
    """Возвращает входящие запросы (pending, где friend_id = текущий)"""
    requests = Friendship.query.filter_by(friend_id=current_user.id, status='pending').all()
    result = []
    for req in requests:
        user = User.query.get(req.user_id)
        result.append({
            'id': req.id,
            'user': user.to_dict(),
            'created_at': req.created_at.isoformat()
        })
    return jsonify(result)

@app.route('/api/friends/outgoing')
@login_required
def get_outgoing_requests():
    """Возвращает исходящие запросы (pending, где user_id = текущий)"""
    requests = Friendship.query.filter_by(user_id=current_user.id, status='pending').all()
    result = []
    for req in requests:
        friend = User.query.get(req.friend_id)
        result.append({
            'id': req.id,
            'user': friend.to_dict(),
            'created_at': req.created_at.isoformat()
        })
    return jsonify(result)

@app.route('/api/friends/search')
@login_required
def search_users():
    """Поиск пользователей по имени (исключая себя и уже имеющих отношения)"""
    q = request.args.get('q', '').strip()
    if not q:
        return jsonify([])
    # Получаем всех пользователей, кроме себя
    users = User.query.filter(User.id != current_user.id, User.username.ilike(f'%{q}%')).all()
    # Получаем все friendship'ы, где участвует current_user
    friendships = Friendship.query.filter(
        (Friendship.user_id == current_user.id) | (Friendship.friend_id == current_user.id)
    ).all()
    # Собираем id тех, с кем уже есть связь (любой статус)
    related_ids = set()
    for f in friendships:
        if f.user_id == current_user.id:
            related_ids.add(f.friend_id)
        else:
            related_ids.add(f.user_id)
    # Фильтруем пользователей, убирая связанных
    result = [u.to_dict() for u in users if u.id not in related_ids]
    return jsonify(result)

@app.route('/api/friends/send', methods=['POST'])
@login_required
def send_friend_request():
    data = request.get_json()
    friend_id = data.get('friend_id')
    if not friend_id:
        return jsonify({'error': 'friend_id required'}), 400
    if friend_id == current_user.id:
        return jsonify({'error': 'Cannot add yourself'}), 400
    # Проверяем, нет ли уже существующей связи
    existing = Friendship.query.filter(
        ((Friendship.user_id == current_user.id) & (Friendship.friend_id == friend_id)) |
        ((Friendship.user_id == friend_id) & (Friendship.friend_id == current_user.id))
    ).first()
    if existing:
        return jsonify({'error': 'Already exists'}), 400
    friendship = Friendship(user_id=current_user.id, friend_id=friend_id, status='pending')
    db.session.add(friendship)
    db.session.commit()
    return jsonify({'success': True})

@app.route('/api/friends/accept', methods=['POST'])
@login_required
def accept_friend_request():
    data = request.get_json()
    request_id = data.get('request_id')
    friendship = Friendship.query.get(request_id)
    if not friendship or friendship.friend_id != current_user.id:
        return jsonify({'error': 'Invalid request'}), 404
    friendship.status = 'accepted'
    db.session.commit()
    return jsonify({'success': True})

@app.route('/api/friends/reject', methods=['POST'])
@login_required
def reject_friend_request():
    data = request.get_json()
    request_id = data.get('request_id')
    friendship = Friendship.query.get(request_id)
    if not friendship or friendship.friend_id != current_user.id:
        return jsonify({'error': 'Invalid request'}), 404
    friendship.status = 'rejected'  # или можно просто удалить
    db.session.commit()
    return jsonify({'success': True})

# ---- API для сообщений ----
@app.route('/api/messages/<int:contact_id>')
@login_required
def get_messages(contact_id):
    messages = Message.query.filter(
        ((Message.sender_id == current_user.id) & (Message.receiver_id == contact_id)) |
        ((Message.sender_id == contact_id) & (Message.receiver_id == current_user.id))
    ).order_by(Message.timestamp).all()
    return jsonify([m.to_dict() for m in messages])

# ---- WebSocket события ----
@socketio.on('connect')
def handle_connect():
    user_id = session.get('_user_id')
    if not user_id:
        disconnect()
        return False
    user = User.query.get(int(user_id))
    if not user:
        disconnect()
        return False
    user_sid_map[request.sid] = user.id
    return True

@socketio.on('disconnect')
def handle_disconnect():
    if request.sid in user_sid_map:
        del user_sid_map[request.sid]

@socketio.on('send_message')
def handle_message(data):
    sender_id = user_sid_map.get(request.sid)
    if not sender_id:
        disconnect()
        return
    receiver_id = data.get('receiver_id')
    content = data.get('content', '').strip()
    if not receiver_id or not content:
        return
    msg = Message(sender_id=sender_id, receiver_id=receiver_id, content=content)
    db.session.add(msg)
    db.session.commit()
    msg_dict = msg.to_dict()
    # Отправляем отправителю
    emit('new_message', msg_dict, room=request.sid)
    # Отправляем получателю, если онлайн
    for sid, uid in user_sid_map.items():
        if uid == receiver_id:
            emit('new_message', msg_dict, room=sid)
            break

if __name__ == '__main__':
    socketio.run(app, debug=True)