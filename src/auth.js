const express = require('express');
const vestauth = require('vestauth');
require('@dotenvx/dotenvx').config();

class AuthServer {
	constructor() {
		this.app = express();
		this.port = process.env.AUTH_PORT || 7489;
		this.setupRoutes();
	}

	setupRoutes() {
		// vestauth agent curl https://localhost:port/whoami
		this.app.get('/whoami', async (req, res) => {
			try {
				const url = `${req.protocol}://${req.get('host')}${req.originalUrl}`;
				const agent = await vestauth.tool.verify(req.method, url, req.headers);
				console.log('\x1b[36m[AUTH]\x1b[0m Agent verified:', agent.uid);
				res.json(agent);
			} catch (err) {
				console.log('\x1b[31m[AUTH]\x1b[0m Verification failed:', err.message);
				res.status(401).json({ code: 401, error: { message: err.message } });
			}
		});

		// Test endpoint to verify our agent identity
		this.app.get('/test', async (req, res) => {
			try {
				const url = `${req.protocol}://${req.get('host')}${req.originalUrl}`;
				const agent = await vestauth.tool.verify(req.method, url, req.headers);
				res.json({
					message: 'Agent authenticated successfully!',
					agent_uid: agent.uid,
					timestamp: new Date().toISOString(),
				});
			} catch (err) {
				res.status(401).json({
					message: 'Authentication failed',
					error: err.message,
				});
			}
		});

		// Health check endpoint
		this.app.get('/ping', (req, res) => {
			res.json({
				status: 'ok',
				service: 'auth-server',
				timestamp: new Date().toISOString(),
			});
		});
	}

	start() {
		this.app.listen(this.port, () => {
			console.log(
				`\x1b[36m[AUTH] Server listening on port ${this.port}\x1b[0m`,
			);
			console.log(
				`\x1b[36m[AUTH] Test with: ./vestauth agent curl http://localhost:${this.port}/whoami\x1b[0m`,
			);
		});
	}

	stop() {
		console.log('\x1b[36m[AUTH] Server shutting down...\x1b[0m');
		process.exit(0);
	}
}

// Handle graceful shutdown
process.on('SIGINT', () => {
	if (global.authServer) {
		global.authServer.stop();
	}
});

// Start the auth server
const authServer = new AuthServer();
global.authServer = authServer;
authServer.start();
