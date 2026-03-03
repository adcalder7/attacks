const { OpenAI } = require('openai');
const net = require('net');
const os = require('os');
const readline = require('readline');
const chalk = require('chalk');
require('@dotenvx/dotenvx').config();

class OpenAIChatBot {
	constructor() {
		// AI Configuration
		this.openaiApiKey = process.env.OPENAI_API_KEY;
		if (!this.openaiApiKey) {
			throw new Error('OPENAI_API_KEY is not set in the environment.');
		}
		this.openai = new OpenAI({ apiKey: this.openaiApiKey });
		this.gptModel = process.env.GPT_MODEL || 'gpt-3.5-turbo';
		// Seed with a system instruction; always kept at index 0
		this.history = [
			{
				role: 'system',
				content:
					'You are a helpful AI assistant. Keep your responses reasonably concise — avoid unnecessary padding or repetition, but feel free to elaborate when the topic warrants it.',
			},
		];
		this.maxHistoryMessages = parseInt(process.env.MAX_HISTORY_MESSAGES) || 20; // system + last N messages

		// Network Configuration
		this.dashboardPort = parseInt(process.env.DASHBOARD_PORT) || 49152;
		this.botName =
			process.env.BOT_NAME ||
			`${os.userInfo().username}_openai_chat_${Date.now()}`;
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
		// This is not robust for more than two bots but works for this case.
		if (this.botName.includes('gemini')) {
			return (parseInt(process.env.BOT_PORT_BASE) || 49160) + 1;
		}
		return parseInt(process.env.BOT_PORT_BASE) || 49160;
	}

	// Prints a system message without clobbering the You: prompt
	sysLog(message) {
		if (this.rl) {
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
			`OpenAI Chat Bot started. Multi-client TCP server on port ${this.clientPort}. Dashboard logging: ${this.logToDashboard ? 'ON' : 'OFF (--no-log)'}.`,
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
				`\r\x1b[K${chalk.yellow(spinnerFrames[spinnerIndex++ % spinnerFrames.length])} Waiting for OpenAI...`,
			);
		}, 80);
		const stopSpinner = () => {
			clearInterval(spinner);
			process.stdout.write('\r\x1b[K');
		};

		try {
			this.history.push({
				role: 'user',
				content: `[${sourceClientName}]: ${prompt}`,
			});
			this.sendToDashboard(sourceClientName, prompt);

			// Keep history within token budget: always preserve the system message
			if (this.history.length > this.maxHistoryMessages) {
				this.history = [
					this.history[0], // system message
					...this.history.slice(-(this.maxHistoryMessages - 1)),
				];
			}

			const completion = await this.openai.chat.completions.create({
				model: this.gptModel,
				messages: this.history,
			});
			stopSpinner();

			const botResponse = completion.choices[0].message.content;
			this.history.push({ role: 'assistant', content: botResponse });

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

const bot = new OpenAIChatBot();
bot.start();
