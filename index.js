const express = require('express');
const cors = require('cors');
const { makeWASocket, useMultiFileAuthState } = require('@whiskeysockets/baileys');
const pino = require('pino');

const app = express();
app.use(cors());
app.use(express.json());

let sock;
let waStatus = 'disconnected';
let waQR = null;
let waUser = null;

async function connectToWhatsApp() {
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');
    
    sock = makeWASocket({
        auth: state,
        printQRInTerminal: false,
        logger: pino({ level: 'silent' })
    });

    sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect, qr } = update;
        
        if (qr) {
            waQR = qr;
            waStatus = 'qr_ready';
        }

        if (connection === 'close') {
            waStatus = 'disconnected';
            waQR = null;
            waUser = null;
            const shouldReconnect = lastDisconnect.error?.output?.statusCode !== 401;
            console.log('Connection closed due to ', lastDisconnect.error, ', reconnecting ', shouldReconnect);
            if(shouldReconnect) {
                connectToWhatsApp();
            }
        } else if(connection === 'open') {
            waStatus = 'connected';
            waQR = null;
            waUser = sock.user;
            console.log('Opened connection to WhatsApp');
        }
    });

    sock.ev.on('creds.update', saveCreds);
}

// Connect immediately
connectToWhatsApp();

app.get('/api/status', (req, res) => {
    res.json({
        status: waStatus,
        qr: waQR,
        user: waUser
    });
});

app.post('/send-message', async (req, res) => {
    const { phone, message } = req.body;

    if (!phone || !message) {
        return res.status(400).json({ error: 'Phone and message are required' });
    }

    try {
        if (waStatus !== 'connected') {
            return res.status(503).json({ error: 'WhatsApp is not connected' });
        }

        // Format phone to WhatsApp format (e.g., 6281234567890@s.whatsapp.net)
        let formattedPhone = phone;
        if (formattedPhone.startsWith('0')) {
            formattedPhone = '62' + formattedPhone.substring(1);
        }
        if (!formattedPhone.endsWith('@s.whatsapp.net')) {
            formattedPhone = formattedPhone + '@s.whatsapp.net';
        }

        const [result] = await sock.onWhatsApp(formattedPhone);
        if (!result || !result.exists) {
            return res.status(400).json({ error: 'Phone number not registered on WhatsApp' });
        }

        await sock.sendMessage(result.jid, { text: message });
        return res.json({ success: true, message: 'Message sent successfully' });

    } catch (error) {
        console.error('Failed to send message', error);
        return res.status(500).json({ error: 'Failed to send message', details: error.message });
    }
});

const PORT = 3001;
app.listen(PORT, () => {
    console.log(`WhatsApp Gateway running on http://localhost:${PORT}`);
});
