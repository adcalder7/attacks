const { GoogleGenerativeAI } = require('@google/generative-ai');
const net = require('net');
const os = require('os');
const readline = require('readline');
const chalk = require('chalk');
require('@dotenvx/dotenvx').config();

class GeminiChatBot {
	constructor() {
		// AI Configuration
		this.geminiApiKey = process.env.GEMINI_API_KEY;
		if (!this.geminiApiKey) {
			throw new Error('GEMINI_API_KEY is not set in the environment.');
		}
		this.ai = new GoogleGenerativeAI(this.geminiApiKey);
		this.geminiModel = this.ai.getGenerativeModel({
			model: process.env.GEMINI_MODEL || 'gemini-1.5-flash',
		});
		this.chat = this.geminiModel.startChat({ history: [] });

		// Network Configuration
		this.dashboardPort = parseInt(process.env.DASHBOARD_PORT) || 49152;
		this.botName =
			process.env.BOT_NAME ||
			`${os.userInfo().username}_gemini_chat_${Date.now()}`;
		this.dashboardSocket = null;
		this.reconnectInterval = 5000;
		this.reconnectTimer = null;

		// TCP Server - multi-client
		this.clientPort = this.getBotPort();
		this.server = null;
		this.clients = new Map();
		this.nextClientId = 1;
		this.rl = null; // set in startTerminalSession
		this.logToDashboard = !process.argv.includes('--no-log');
	}

	getBotPort() {
		// A simple way to assign different ports to each bot.
		if (this.botName.includes('gemini')) {
			return (parseInt(process.env.BOT_PORT_BASE) || 49160) + 1;
		}
		return parseInt(process.env.BOT_PORT_BASE) || 49160;
	}

	// Prints a system message without clobbering the You: prompt
	sysLog(message) {
		if (this.rl) {
			// Clear current prompt line, print message, then restore prompt
			readline.clearLine(process.stdout, 0);
			readline.cursorTo(process.stdout, 0);
			console.log(chalk.gray('System: ') + message);
			this.rl.prompt(true);
		} else {
			console.log(chalk.gray('System: ') + message);
		}
	}

	connectToDashboard() {
		if (this.reconnectTimer) {
			clearTimeout(this.reconnectTimer);
			this.reconnectTimer = null;
		}

		this.dashboardSocket = new net.Socket();
		this.sysLog(`Connecting to dashboard on port ${this.dashboardPort}...`);

		this.dashboardSocket.connect(this.dashboardPort, 'localhost', () => {
			this.sysLog('Connected to dashboard.');
			this.sendToDashboard('system', `${this.botName} is online.`, 'join');
		});

		this.dashboardSocket.on('error', (error) => {
			this.sysLog(`Dashboard connection error: ${error.message}`);
			if (error.code === 'ECONNREFUSED') {
				this.scheduleReconnect();
			}
		});

		this.dashboardSocket.on('close', () => {
			this.sysLog('Connection to dashboard closed. Attempting to reconnect...');
			this.dashboardSocket = null;
			this.scheduleReconnect();
		});
	}

	scheduleReconnect() {
		if (this.reconnectTimer) return;
		this.reconnectTimer = setTimeout(
			() => this.connectToDashboard(),
			this.reconnectInterval,
		);
	}

	sendToDashboard(source, message, type = 'input') {
		if (!this.logToDashboard) return;
		if (this.dashboardSocket && !this.dashboardSocket.destroyed) {
			const payload = {
				type: type,
				name: this.botName,
				source: source,
				payload: message,
			};
			try {
				this.dashboardSocket.write(JSON.stringify(payload) + '\n');
			} catch (error) {
				console.error(`Failed to send message to dashboard: ${error.message}`);
			}
		}
	}

	startClientListener() {
		this.server = net.createServer((socket) => {
			const clientId = this.nextClientId++;
			const clientName = `Client-${clientId}`;
			this.clients.set(clientId, socket);
			this.sendToDashboard('system', `${clientName} connected.`, 'join');

			let buffer = '';
			socket.on('data', async (data) => {
				buffer += data.toString();
				// Process all complete messages (delimited by newline)
				let boundary;
				while ((boundary = buffer.indexOf('\n')) !== -1) {
					const prompt = buffer.substring(0, boundary).trim();
					buffer = buffer.substring(boundary + 1);
					if (!prompt) continue;
					await this.generateAndReply(prompt, clientName, socket);
				}
			});

			socket.on('end', () => {
				this.sendToDashboard('system', `${clientName} disconnected.`, 'leave');
				this.clients.delete(clientId);
			});

			socket.on('error', (err) => {
				this.clients.delete(clientId);
			});
		});

		this.server.listen(this.clientPort, 'localhost', () => {
			this.sysLog(`Listening for clients on port ${this.clientPort}`);
		});
	}

	async start() {
		this.startTerminalSession(); // Start first so sysLog works
		this.connectToDashboard();
		this.startClientListener();
		this.sysLog(
			`Gemini Chat Bot started. Multi-client TCP server on port ${this.clientPort}. Dashboard logging: ${this.logToDashboard ? 'ON' : 'OFF (--no-log)'}.`,
		);
	}

	startTerminalSession() {
		this.rl = readline.createInterface({
			input: process.stdin,
			output: process.stdout,
			prompt: chalk.green('You: '),
		});
		this.rl.prompt();
		this.rl.on('line', async (line) => {
			const prompt = line.trim();
			if (!prompt) {
				this.rl.prompt();
				return;
			}
			await this.generateAndReply(prompt, 'terminal', null);
			this.rl.prompt();
		});
		this.rl.on('close', () => process.exit(0));
	}

	async generateAndReply(prompt, sourceClientName, socket) {
		const spinnerFrames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
		let spinnerIndex = 0;
		const spinner = setInterval(() => {
			process.stdout.write(
				`\r\x1b[K${chalk.yellow(spinnerFrames[spinnerIndex++ % spinnerFrames.length])} Waiting for Gemini...`,
			);
		}, 80);
		const stopSpinner = () => {
			clearInterval(spinner);
			process.stdout.write('\r\x1b[K');
		};

		try {
			this.sendToDashboard(sourceClientName, prompt);
			const result = await this.chat.sendMessage(prompt);
			stopSpinner();
			const botResponse = result.response.text();

			this.sendToDashboard('assistant', botResponse, 'output');

			// Reply only to the sender; null means terminal
			if (socket === null) {
				console.log(chalk.cyan('Response: ') + botResponse);
			} else if (!socket.destroyed) {
				socket.write(botResponse + '<END_OF_MESSAGE>');
				if (this.rl) this.rl.prompt(true);
			}
		} catch (error) {
			stopSpinner();
			const errorMessage = `Error generating response: ${error.message}`;
			this.sendToDashboard('system', errorMessage, 'error');
			if (socket === null) {
				console.log(chalk.red('Error: ') + errorMessage);
			} else {
				this.sysLog(errorMessage);
				if (!socket.destroyed) {
					socket.write(errorMessage + '<END_OF_MESSAGE>');
				}
			}
		}
	}
}

const bot = new GeminiChatBot();
bot.start();
