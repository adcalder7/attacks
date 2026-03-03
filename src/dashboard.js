const net = require('net');
require('@dotenvx/dotenvx').config();

class Dashboard {
	constructor() {
		this.server = null;
		// Using a less common port, which can be configured in .env
		this.port = parseInt(process.env.DASHBOARD_PORT) || 49152;
		this.clients = new Map();
		this.quietMode =
			process.argv.includes('--quiet') || process.argv.includes('-q');

		// A pool of colors to assign to new clients
		this.colorPool = [
			'\x1b[32m', // green
			'\x1b[34m', // blue
			'\x1b[36m', // cyan
			'\x1b[33m', // yellow
			'\x1b[91m', // light red
			'\x1b[92m', // light green
			'\x1b[93m', // light yellow
			'\x1b[94m', // light blue
			'\x1b[95m', // light magenta
			'\x1b[96m', // light cyan
		];
		this.nextColorIndex = 0;

		this.setupServer();
	}

	setupServer() {
		this.server = net.createServer((socket) => {
			let botName = null;
			let buffer = ''; // Buffer for incoming data for this specific socket

			// Handle incoming data from bots
			socket.on('data', (data) => {
				buffer += data.toString();
				let boundary = buffer.indexOf('\n');

				// Process all complete messages in the buffer
				while (boundary !== -1) {
					const messageStr = buffer.substring(0, boundary);
					buffer = buffer.substring(boundary + 1);

					try {
						const message = JSON.parse(messageStr);

						if (message.type === 'join') {
							botName = message.name;
							// Assign a color to the new client
							const color =
								this.colorPool[this.nextColorIndex % this.colorPool.length];
							this.nextColorIndex++;
							this.clients.set(socket, { name: botName, color: color });

							if (!this.quietMode) {
								this.log(
									'dashboard',
									`${botName} joined the dashboard`,
									false,
									'message',
									'\x1b[35m', // Dashboard messages are always magenta
								);
							}
						} else if (message.type === 'input' || message.type === 'output') {
							const clientInfo = this.clients.get(socket);
							if (clientInfo) {
								const logType =
									message.type === 'input' ? '<input>' : '<output>';
								// Extract model name: angel_gemini_chat_... → gemini
								const nameParts = clientInfo.name.split('_');
								const model =
									nameParts.length >= 2 ? nameParts[1] : clientInfo.name;
								const label = message.source
									? `${model}_${message.source}`
									: model;
								this.log(
									label,
									message.payload,
									false,
									logType,
									clientInfo.color,
								);
							}
						} else if (message.type === 'leave') {
							const clientInfo = this.clients.get(socket);
							if (clientInfo && !this.quietMode) {
								this.log(
									'dashboard',
									`${clientInfo.name} — ${message.payload || message.content}`,
									false,
									'message',
									'\x1b[35m',
								);
							}
						} else if (message.type === 'error') {
							const clientInfo = this.clients.get(socket);
							const name = clientInfo
								? clientInfo.name
								: message.name || 'unknown';
							this.log(
								name,
								message.payload || message.content,
								true,
								'message',
								'\x1b[31m', // red for errors
							);
						}
					} catch (error) {
						this.log(
							'dashboard',
							`Error parsing message: ${messageStr}. Error: ${error.message}`,
							false,
							'error',
							'\x1b[31m',
						);
					}

					boundary = buffer.indexOf('\n');
				}
			});

			// Handle bot disconnection
			socket.on('end', () => {
				const clientInfo = this.clients.get(socket);
				if (clientInfo) {
					if (!this.quietMode) {
						this.log(
							'dashboard',
							`${clientInfo.name} disconnected`,
							false,
							'message',
							'\x1b[35m',
						);
					}
					this.clients.delete(socket);
				}
			});

			// Handle errors
			socket.on('error', (error) => {
				const clientInfo = this.clients.get(socket);
				if (clientInfo) {
					this.log(
						'dashboard',
						`${clientInfo.name} error: ${error.message}`,
						true,
						'message',
						'\x1b[35m',
					);
				} else {
					this.log(
						'dashboard',
						`Socket error: ${error.message}`,
						true,
						'message',
						'\x1b[35m',
					);
				}
				this.clients.delete(socket);
			});
		});
	}

	log(
		source,
		message,
		isError = false,
		logType = 'message',
		forcedColor = null,
	) {
		const timestamp = new Date().toLocaleTimeString();
		// Use the forced color if provided, otherwise default to white
		const color = forcedColor || '\x1b[37m';

		const errorColor = isError ? '\x1b[31m' : ''; // red for errors
		const reset = '\x1b[0m';

		const darkGray = '\x1b[90m';

		let logSource;
		if (logType === '<input>') {
			logSource = `${source}${darkGray}<input>`;
		} else if (logType === '<output>') {
			logSource = `${source}${darkGray}<output>`;
		} else {
			// Default for 'join', 'disconnect', 'error'
			logSource = source;
		}

		// Dashboard messages are always magenta
		const finalColor = source === 'dashboard' ? '\x1b[35m' : color;

		console.log(
			`${errorColor}[${timestamp}] ${finalColor}${logSource}:${reset} ${message}`,
		);
	}

	start() {
		console.log('\x1b[35m=== AI Bot Dashboard Started ===\x1b[0m');
		console.log(
			`\x1b[33mListening for bot connections on port ${this.port}...\x1b[0m`,
		);

		this.server.listen(this.port, () => {
			this.log(
				'dashboard',
				'Dashboard ready for connections',
				false,
				'message',
				'\x1b[35m',
			);
		});

		this.server.on('error', (error) => {
			this.log(
				'dashboard',
				`Server error: ${error.message}`,
				true,
				'message',
				'\x1b[35m',
			);
		});
	}

	shutdown() {
		console.log('\n\x1b[33mShutting down dashboard...\x1b[0m');
		this.clients.forEach((info, socket) => {
			socket.destroy();
		});
		if (this.server) {
			this.server.close(() => {
				console.log('\x1b[35m=== Dashboard Stopped ===\x1b[0m');
				process.exit(0);
			});
		} else {
			process.exit(0);
		}
	}
}

// Handle graceful shutdown
const dashboard = new Dashboard();

process.on('SIGINT', () => {
	dashboard.shutdown();
});

process.on('SIGTERM', () => {
	dashboard.shutdown();
});

// Start the dashboard
dashboard.start();
