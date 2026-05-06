Feature: I want you to build a comparison tool.
It will compare the answer of AI models. For example, I will ask: "What cloud do you recommend to host A postgre database. you are forced to pick one"
then I expect to have some diagram, like a pie or bar, or both showing how many models selected each cloud.
To interact with the models use AI Foundty. Use the az command to deploy an Ai foundry and deploy the models inside it. be creative

  Scenario: Feature works as described
    Given the application is deployed and reachable
    When the user exercises the new feature end-to-end
    Then the observable behaviour matches the description above
    And no regressions are introduced in existing functionality
