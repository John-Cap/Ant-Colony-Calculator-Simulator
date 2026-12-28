// Import this file once to register every gate the calculator board uses.
import "./and_driver.js";
import "./xor_driver.js";
import { registerDriver } from "./drivers.js";
import { GateORANDDriver } from "./or_and_driver.js";

registerDriver("GateORAND", GateORANDDriver);