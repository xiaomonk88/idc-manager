// 登录页面逻辑（统一识别管理员与车友 TG 账号）
document.addEventListener('DOMContentLoaded', () => {
    fetch('/api/version')
        .then(r => r.ok ? r.json() : null)
        .then(data => {
            const el = document.getElementById('loginVersion');
            if (el && data && data.version) {
                el.textContent = `v${data.version}`;
            }
        })
        .catch(() => {});

    // 如果已有 token，按角色直接跳转到对应页面
    if (localStorage.getItem('token')) {
        const savedRole = localStorage.getItem('role');
        window.location.href = savedRole === 'user' ? '/my' : '/dashboard';
        return;
    }

    const form = document.getElementById('loginForm');
    const btn = document.getElementById('loginBtn');
    const errorMsg = document.getElementById('errorMsg');
    const errorText = document.getElementById('errorText');

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errorMsg.classList.remove('show');

        const username = document.getElementById('username').value.trim();
        const password = document.getElementById('password').value;

        if (!username || !password) {
            showError('请输入用户名和密码');
            return;
        }

        btn.classList.add('loading');
        btn.disabled = true;

        try {
            const res = await fetch('/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, password })
            });

            if (!res.ok) {
                let msg = '登录失败';
                try {
                    const data = await res.json();
                    msg = data.detail || msg;
                } catch (e) {
                    msg = `服务器错误 (${res.status})`;
                }
                showError(msg);
                return;
            }

            const data = await res.json();
            const role = data.role || 'admin';
            localStorage.setItem('token', data.access_token);
            localStorage.setItem('role', role);
            window.location.href = role === 'user' ? '/my' : '/dashboard';

        } catch (err) {
            showError('网络连接失败，请检查网络');
        } finally {
            btn.classList.remove('loading');
            btn.disabled = false;
        }
    });

    function showError(msg) {
        errorText.textContent = msg;
        errorMsg.classList.add('show');
    }
});
