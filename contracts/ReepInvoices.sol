// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IInvoiceAgentId {
    function balanceOf(address holder) external view returns (uint256);
}

/// @notice Public invoices settle directly to their creator in native BNB. Only the designated payer can pay.
contract ReepInvoices {
    struct Request {
        address payable recipient;
        uint128 amount;
        uint64 expiresAt;
        bool closed;
        address payer;
        address designatedPayer;
    }

    IInvoiceAgentId public immutable agentId;
    mapping(uint256 => Request) public requests;
    uint256 public requestCount;

    error AgentIdRequired();
    error InvalidRequest();
    error Unavailable();
    error WrongAmount();
    error PayoutFailed();
    error Unauthorized();

    event RequestCreated(uint256 indexed id, address indexed recipient, uint128 amount, uint64 expiresAt, address indexed designatedPayer);
    event RequestPaid(uint256 indexed id, address indexed payer);
    event RequestCancelled(uint256 indexed id);

    constructor(address agentIdContract) {
        if (agentIdContract.code.length == 0) revert InvalidRequest();
        agentId = IInvoiceAgentId(agentIdContract);
    }

    function create(uint128 amount, uint64 expiresAt, address designatedPayer) external returns (uint256 id) {
        if (amount == 0 || expiresAt <= block.timestamp || designatedPayer == address(0) || designatedPayer == msg.sender) {
            revert InvalidRequest();
        }
        if (agentId.balanceOf(msg.sender) == 0 || agentId.balanceOf(designatedPayer) == 0) revert AgentIdRequired();

        id = ++requestCount;
        requests[id] = Request(payable(msg.sender), amount, expiresAt, false, address(0), designatedPayer);
        emit RequestCreated(id, msg.sender, amount, expiresAt, designatedPayer);
    }

    function pay(uint256 id) external payable {
        Request storage request = requests[id];
        if (request.recipient == address(0) || request.closed || request.expiresAt <= block.timestamp) revert Unavailable();
        if (msg.sender != request.designatedPayer) revert Unauthorized();
        if (agentId.balanceOf(msg.sender) == 0) revert AgentIdRequired();
        if (msg.value != request.amount) revert WrongAmount();

        request.closed = true;
        request.payer = msg.sender;
        (bool success,) = request.recipient.call{value: msg.value}("");
        if (!success) revert PayoutFailed();
        emit RequestPaid(id, msg.sender);
    }

    function cancel(uint256 id) external {
        Request storage request = requests[id];
        if (request.recipient != msg.sender) revert Unauthorized();
        if (request.closed) revert Unavailable();

        request.closed = true;
        emit RequestCancelled(id);
    }
}
